// Secure email (COMM-051): the email says only that something waits. The words and files are read on a page of ours, with a password that the
// staff member tells the person another way, until a day that is set. It can be withdrawn at any time.
// Precedents: Gmail confidential mode (ends on a date, passcode, remove access), Paubox and Virtru secure portals.
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { now } from '../../lib/clock.js';
import { badRequest, HttpError, notFound } from '../../lib/errors.js';
import { phoneText } from '../../lib/words.js';
import { hashPassword, passwordMatches, tokenHash } from '../documents/sharing.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { filesById } from './files.js';
import { type Lang } from './rules.js';
import { threadFor } from './service.js';

export const secureShape = z.object({ days: z.number().int().min(1).max(365), password: z.string().min(6, 'The password must be at least 6 characters.').max(100) });
export type SecureInput = z.infer<typeof secureShape>;

export function newSecureEmail(input: SecureInput, agency: { name: string; phone: string | null; lang: Lang }, zone: string, at: Date) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(at.getTime() + input.days * 86_400_000);
  const es = agency.lang === 'es'; const day = new Intl.DateTimeFormat(es ? 'es-US' : 'en-US', { dateStyle: 'long', timeZone: zone }).format(expires);
  const link = `${publicBaseUrl()}/secure/${token}`; const who = agency.name; const phone = agency.phone?.trim() ? phoneText(agency.phone.trim()) : null;
  const call = es ? `llame a ${who}${phone ? ` al ${phone}` : ''}` : `call ${who}${phone ? ` at ${phone}` : ''}`;
  return {
    token, expires,
    outside: es
      ? { subject: `${who} le envió un correo seguro`, body: `${who} le envió un correo seguro. Para proteger su privacidad, se abre en una página segura.\n\nAbrir el correo seguro: ${link}\n\nNecesitará una contraseña. ${who} se la dará por separado. Si no la tiene, ${call}.\n\nEl enlace vence el ${day}.\n\n--\n${who}\nSi recibió este correo por error, bórrelo y ${call}. Gracias.` }
      : { subject: `${who} sent you a secure email`, body: `${who} sent you a secure email. To protect your privacy, it opens on a secure page.\n\nOpen secure email: ${link}\n\nYou’ll need a password, which ${who} will give you separately. If you don’t have it, please ${call}.\n\nThe link expires on ${day}.\n\n--\n${who}\nIf you received this email by mistake, please delete it and ${call}. Thank you.` },
  };
}

export async function keepSecureEmail(q: typeof query, agencyId: string, messageId: string, made: { token: string; expires: Date }, password: string, at: Date) {
  await q(`insert into msg_secure_email (agency_id, message_id, token_hash, password_hash, expires_at, created_at) values ($1,$2,$3,$4,$5,$6)`, [agencyId, messageId, tokenHash(made.token), hashPassword(password), made.expires, at]);
}

const tries = new Map<string, { n: number; until: number }>();

/** A wrong, ended or withdrawn link all answer the same way; ten wrong passwords close it for fifteen minutes. */
export async function openSecureEmail(token: string, password: string | undefined, ip: string, count: boolean) {
  const [row] = await query<{ id: string; agency_id: string; message_id: string; password_hash: string; expires_at: string; agency_name: string; timezone: string; own_name: string; phone: string | null; branding: { logoUrl?: string; logoNamed?: boolean } | null }>(
    `select s.id, s.agency_id, s.message_id, s.password_hash, s.expires_at, a.timezone, coalesce(a.settings->'messaging'->>'displayName', a.name) as agency_name, a.name as own_name, coalesce(nullif(a.settings->'messaging'->>'helpPhone', ''), a.phone) as phone, a.branding
       from msg_secure_email s join agency a on a.id = s.agency_id join msg_message m on m.id = s.message_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > $2 and m.deleted_at is null and m.status not in ('cancelled','blocked')`, [tokenHash(token), now()]);
  if (!row) {
    // A link we made, now ended or withdrawn: say who to call. A link we never made says nothing about anybody.
    const [was] = await query<{ agency: string; phone: string | null }>(`select coalesce(a.settings->'messaging'->>'displayName', a.name) as agency, coalesce(nullif(a.settings->'messaging'->>'helpPhone', ''), a.phone) as phone
      from msg_secure_email s join agency a on a.id = s.agency_id where s.token_hash = $1`, [tokenHash(token)]);
    throw Object.assign(new HttpError(404, 'link_ended', 'This link has expired or was withdrawn.'), was ? { details: { agency: was.agency, phone: was.phone ? phoneText(was.phone) : null } } : {});
  }
  enterAgency(row.agency_id);
  // The logo only under the agency's own name: under a neutral one it would give the agency away.
  const who = { agency: row.agency_name, phone: row.phone ? phoneText(row.phone) : null, branding: row.agency_name === row.own_name && row.branding?.logoUrl ? { logoUrl: row.branding.logoUrl, logoNamed: row.branding.logoNamed === true } : null };
  if (!password) return { ...who, locked: true as const };
  const at = now().getTime(); const seen = tries.get(row.id);
  if (seen && seen.until > at && seen.n >= 10) throw new HttpError(429, 'too_many', 'Too many wrong passwords. Try again in 15 minutes.');
  if (!passwordMatches(password, row.password_hash)) {
    const n = seen && seen.until > at ? seen.n + 1 : 1; tries.set(row.id, { n, until: at + 15 * 60_000 });
    throw Object.assign(new HttpError(401, 'wrong_password', 'Incorrect password.'), { details: { left: 10 - n } });
  }
  tries.delete(row.id);
  const [m] = await query<{ subject: string | null; body: string; doc: unknown; attachments: Array<{ id: string; name: string; size: number }>; author_name: string; thread_id: string; meta: { secure_subject?: string } }>(
    `select subject, body, doc, attachments, author_name, thread_id, meta from msg_message where id = $1`, [row.message_id]);
  if (count) {
    await query(`update msg_secure_email set opens = opens + 1, last_opened_at = $2 where id = $1`, [row.id, now()]);
    await audit({ agencyId: row.agency_id, userId: null, userName: 'Secure email link', action: 'view', object: 'conversation', recordId: m!.thread_id, summary: 'A secure email was opened', ip });
  }
  return { ...who, locked: false as const, from: m!.author_name, subject: m!.subject, body: m!.body, doc: m!.doc, ends: row.expires_at, zone: row.timezone, files: m!.attachments.map((f: { id: string; name: string; size: number; mime?: string }) => ({ id: f.id, name: f.name, size: f.size, mime: f.mime ?? null })) };
}

/** One file of a secure email, after the same checks. */
export async function secureFile(token: string, password: string, fileId: string, ip: string) {
  const shown = await openSecureEmail(token, password, ip, false);
  if (shown.locked || !shown.files.some((f) => f.id === fileId)) throw notFound('File');
  const [s] = await query<{ agency_id: string }>(`select agency_id from msg_secure_email where token_hash = $1`, [tokenHash(token)]);
  const [file] = await filesById(s!.agency_id, [fileId]);
  if (!file) throw notFound('File');
  return file;
}

defineAction({
  name: 'withdraw_secure_email', title: 'Withdraw secure email', effect: 'change', permission: ['conversation.edit'], description: 'Ends the link of a secure email at once, so it can not be read anymore.',
  input: z.object({ message_id: z.string().uuid().describe('The secure email.') }),
  run: async (ctx, i) => {
    const [m] = await query<{ thread_id: string }>(`select thread_id from msg_message where id = $1 and agency_id = $2`, [i.message_id, ctx.agency.id]);
    if (!m) throw notFound('Message');
    await threadFor(ctx, m.thread_id, 'edit');
    const done = await query(`update msg_secure_email set revoked_at = $2 where message_id = $1 and revoked_at is null returning id`, [i.message_id, now()]);
    if (!done.length) throw badRequest('This secure email is already withdrawn.');
    await query(`update msg_message set meta = jsonb_set(meta, '{secure,withdrawn}', 'true') where id = $1`, [i.message_id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'change', object: 'conversation', recordId: m.thread_id, summary: 'Withdrew a secure email', ip: ctx.ip });
    return { ok: true };
  },
});
