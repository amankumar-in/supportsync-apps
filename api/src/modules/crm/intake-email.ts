// The agency's intake address. A message sent or forwarded to it becomes a lead: the text on its timeline, the files on the lead. Only this
// address is read, never anybody's own mailbox. Writing to us is no consent to be texted or put on a list, so none is recorded.
import { Readable } from 'node:stream';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { systemCtx } from '../workflow/store.js';
import { takeInquiry } from './inquiries.js';

export interface MailFile { filename: string; content: Buffer }
export interface IntakeMail { from: string; subject: string | null; text: string; providerId: string; files: MailFile[]; /** Files that could not be fetched. */ lost?: string[] }

const ADDRESS = /([^<>\s"',;]+@[^<>\s"',;]+\.[^<>\s"',;]+)/;
const mailbox = (raw: string) => ADDRESS.exec(raw)?.[1]?.toLowerCase() ?? null;
const personIn = (raw: string) => raw.replace(/<[^>]*>/g, '').replace(ADDRESS, '').replace(/["'()[\]]|mailto:/g, '').trim();

/** Which agency an intake address belongs to. */
export async function agencyForIntake(addresses: string[]): Promise<string | null> {
  const list = addresses.map(mailbox).filter((a): a is string => Boolean(a)); if (!list.length) return null;
  const [row] = await query<{ id: string }>(`select id from agency where status <> 'suspended' and lower(settings->'crm'->>'intake_email') = any($1) limit 1`, [list]); return row?.id ?? null;
}

/** Who wrote the message. In a forwarded message that is the first "From:" below the line that says it was forwarded. */
export function writerOf(mail: Pick<IntakeMail, 'from' | 'subject' | 'text'>, forwardedByStaff: boolean): { name: string; email: string | null; text: string } {
  const lines = mail.text.replace(/\r\n/g, '\n').split('\n'); const mark = lines.findIndex((l) => /^\s*(-{2,}\s*(Forwarded message|Original Message)\s*-{2,}|Begin forwarded message:)\s*$/i.test(l));
  const forwarded = mark >= 0 || forwardedByStaff || /^\s*fwd?:/i.test(mail.subject ?? '');
  const at = forwarded ? lines.findIndex((l, i) => i > mark && /^[\s>*]*From:/i.test(l)) : -1;
  if (at < 0) return { name: personIn(mail.from), email: forwardedByStaff ? null : mailbox(mail.from), text: mail.text.trim() };
  const from = lines[at]!.replace(/^[\s>*]*From:\**\s*/i, ''); return { name: personIn(from), email: mailbox(from), text: mail.text.trim() };
}

export async function takeIntakeMail(agencyId: string, mail: IntakeMail): Promise<{ leadId: string | null; isNew: boolean; refused: string[] }> {
  const sender = mailbox(mail.from); const none = { leadId: null, isNew: false, refused: [] };
  // Robots that answer robots: a bounce or an out-of-office reply is nobody asking for something.
  if (!sender || /^(mailer-daemon|postmaster|bounces?)([+@-]|$)/i.test(sender) || /^\s*(automatic reply|out of office|undeliverable|delivery status notification)/i.test(mail.subject ?? '')) return none;
  if ((await query(`select 1 from activity where agency_id = $1 and object = 'lead' and meta->>'mail_id' = $2 limit 1`, [agencyId, mail.providerId])).length) return none;
  const staff = await query(`select 1 from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and lower(u.email) = $2`, [agencyId, sender]);
  const who = writerOf(mail, staff.length > 0); const ctx: Ctx = await systemCtx(agencyId); const words = who.name.split(/\s+/).filter(Boolean); const turned = /^([^,]+),\s*(.+)$/.exec(who.name);
  const [first, last] = turned ? [turned[2]!, turned[1]!] : words.length > 1 ? [words.slice(0, -1).join(' '), words.at(-1)!] : [words[0] ?? who.email?.split('@')[0] ?? 'Email inquiry', undefined];
  const { leadId, isNew } = await takeInquiry(ctx, { facts: { first_name: first.slice(0, 100), last_name: last?.slice(0, 100), email: who.email ?? undefined, source: 'email', source_detail: 'Intake email' }, ownerId: null, title: (mail.subject?.trim() || 'Email').slice(0, 300), text: who.text.slice(0, 20_000), kind: 'email', meta: { mail_id: mail.providerId, direction: 'in' } });
  const refused = [...(mail.lost ?? [])];
  for (const file of mail.files) { const problem = await keep(ctx, leadId, file); if (problem) refused.push(file.filename); }
  // Someone has to know that a file is missing: the sender believes that we have it.
  if (refused.length) await query(`update activity set meta = meta || $3::jsonb, body = coalesce(body, '') || $4 where agency_id = $1 and meta->>'mail_id' = $2`, [agencyId, mail.providerId, JSON.stringify({ refused_files: refused }), `\n\nNot saved: ${refused.join(', ')}. Ask the sender for ${refused.length === 1 ? 'it' : 'them'} again.`]);
  return { leadId, isNew, refused };
}

/** The same checks as an upload by hand: kind of file, size, virus check. */
async function keep(ctx: Ctx, leadId: string, file: MailFile): Promise<string | null> {
  const { acceptedType, discard, keepBlob, receive } = await import('../documents/storage.js'); const { createDocument } = await import('../documents/files.js'); const got = await receive(Readable.from([file.content]));
  try { const { mime } = await acceptedType(ctx.agency.id, file.filename, got.head); const kept = await keepBlob(ctx.agency.id, got, mime, file.filename); await createDocument(ctx, { name: file.filename, sha256: kept.sha256, size: kept.size, mime, links: [{ object: 'lead', recordId: leadId }], source: 'email' }); return null; } catch (error) { if (error instanceof HttpError) return error.message; throw error; } finally { await discard(got); }
}
