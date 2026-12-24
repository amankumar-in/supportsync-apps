// Passing a message on, and moving files between a conversation and Documents.
// Precedents: Front (Forward stays in the conversation, so the answer comes back to it), Gmail (Save to Drive).
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { logDisclosure } from '../clinical/consents.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { createDocumentFromBuffer, getDocument, assertTakesAway } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { type CopyInput, findCopies } from './email.js';
import { fileBytes, filesById, keepFile, type MessageFile } from './files.js';
import { cleanDoc, docText, textDoc, type RichDoc } from './rich-text.js';
import { addEvent, addParticipant, type MessageRow, participantsOf, sendMessage, type SendResult, threadFor } from './service.js';
import { loadPerson } from './people.js';

const messageFor = async (ctx: Ctx, id: string, action: 'view' | 'edit') => {
  const [m] = await query<MessageRow>(`select * from msg_message where id = $1 and agency_id = $2 and deleted_at is null and channel in ('secure', 'sms', 'email')`, [id, ctx.agency.id]); if (!m) throw notFound('Message');
  return { message: m, thread: await threadFor(ctx, m.thread_id, action) };
};
const whenOf = (ctx: Ctx, at: Date) => new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));

/** The words of the original under what the person adds. */
export function forwardWords(ctx: Ctx, m: MessageRow, note: RichDoc | null): RichDoc {
  const head = ['Forwarded message', `From: ${m.author_name ?? 'Unknown'}${m.from_address ? ` (${m.from_address})` : ''}`, `Date: ${whenOf(ctx, m.created_at)}`, ...(m.subject ? [`Subject: ${m.subject}`] : [])].join('\n');
  return { type: 'doc', content: [...(note?.content ?? []), { type: 'horizontalRule' }, ...textDoc(head).content, ...(m.doc ?? textDoc(m.body)).content] };
}

export interface ForwardInput { messageId: string; to: CopyInput; subject?: string | null; body?: string | null; doc?: unknown; fileIds?: string[]; purpose?: string | null; purposeDetail?: string | null; categories?: DisclosureCategory[]; asAttachment?: boolean; dryRun?: boolean }

export async function forwardMessage(ctx: Ctx, input: ForwardInput): Promise<SendResult> {
  const { message, thread } = await messageFor(ctx, input.messageId, 'edit');
  if (thread.sensitive) throw badRequest('This conversation is marked as sensitive. It is not forwarded by email.');
  const { copies, problems } = await findCopies(ctx, [input.to]); const to = copies[0]; if (!to) throw fieldError('to', problems[0] ?? 'Recipient is required.');
  if (to.userId) throw fieldError('to', `${to.name} works here. Assign the conversation or mention them in a note instead: nothing leaves the inbox that way.`);
  const everyone = await participantsOf(thread.id); const main = everyone.find((p) => p.kind !== 'staff' && p.is_primary) ?? everyone.find((p) => p.kind !== 'staff');
  const about = thread.member_id ?? main?.about_member_id ?? null;
  const person = await loadPerson(ctx.agency.id, to.object!, to.id!);
  // Nobody learns about one member from another one's conversation.
  if (person?.memberId && person.memberId !== about) throw fieldError('to', `${to.name} is ${person.kind === 'member' ? 'another member' : 'a helper of another member'}.`);
  const itself = person?.kind === 'member' && person.memberId === about;
  if (about && !itself) {
    if (!ctx.can('disclosure.create')) throw forbidden('Your role cannot share a member’s messages outside the agency.');
    if (!input.dryRun && !input.purpose) throw fieldError('purpose', 'Purpose is required.');
    if (!input.dryRun && !input.categories?.length) throw fieldError('categories', 'Information shared is required.');
  }
  const kept = new Set(message.attachments.map((f) => f.id)); const attachments: MessageFile[] = (input.fileIds ?? []).map((id) => { const f = message.attachments.find((x) => x.id === id); if (!f || !kept.has(id)) throw badRequest('Choose files of the message.'); return f; });
  const note = cleanDoc(input.doc) ?? (input.body?.trim() ? textDoc(input.body.trim()) : null); const doc = input.asAttachment ? note ?? textDoc('The email is attached.') : forwardWords(ctx, message, note);
  // As a file: the email itself goes along unchanged, and only the note is in the new message.
  if (input.asAttachment && !input.dryRun) {
    if (message.channel !== 'email') throw badRequest('Only an email can be attached as a file.');
    const eml = await mailFile(ctx, message.id);
    attachments.push(await keepFile(ctx.agency.id, { name: eml.name, mime: 'message/rfc822', data: eml.data, object: 'conversation', recordId: thread.id, uploadedBy: ctx.user.id, description: null }));
  }
  const participant = await (input.dryRun ? Promise.resolve(everyone.find((p) => p.ref_object === to.object && p.ref_id === to.id) ?? null) : addParticipant(ctx.agency.id, thread.id, { object: to.object, id: to.id }));
  const send = { channel: 'email' as const, doc, subject: (input.subject?.trim() || `Fwd: ${message.subject ?? 'Message'}`).slice(0, 200), participantId: participant?.id ?? null, attachments, filesChecked: true, keepState: true };
  // The rules are asked first: nothing is written to the disclosure log for an email that may not go.
  if (participant) { const check = await sendMessage(ctx, thread.id, { ...send, dryRun: true }); if (check.checks.some((c) => !c.passed && c.effect === 'block') || check.reasons.length > check.checks.filter((c) => !c.passed).length) return { ...check, outcome: 'blocked' }; if (input.dryRun) return check; }
  else return { outcome: 'preview', message: null, reasons: [], checks: [], outside: { subject: send.subject, body: docText(doc) }, sendAt: null, simulated: false, missing: [], usedFallbackLanguage: false };
  if (about && !itself) await logDisclosure(ctx, { memberId: about, recipientName: to.name, purpose: input.purpose!, purposeDetail: input.purposeDetail ?? null, categories: input.categories!, description: `Forwarded a message from the Inbox${attachments.length ? ` with ${attachments.map((a) => a.name).join(', ')}` : ''}`, route: 'email', documentRef: `message:${message.id}` });
  const sent = await sendMessage(ctx, thread.id, { ...send, undo: false });
  if (sent.outcome !== 'blocked') await addEvent(ctx.agency.id, thread.id, `${ctx.user.name} forwarded a message to ${to.name}.`, { id: ctx.user.id, name: ctx.user.name });
  return sent;
}

/** A copy of a document as a file of a message. The copy is fixed: a later version in Documents does not change what was sent. */
export async function attachDocument(ctx: Ctx, input: { documentId: string; threadId?: string | null }): Promise<MessageFile> {
  if (input.threadId) await threadFor(ctx, input.threadId, 'edit');
  const doc = await getDocument(ctx, input.documentId); if (!ctx.can('document.view')) throw forbidden();
  await assertTakesAway(ctx, doc);
  if (doc.size > 25 * 1024 * 1024) throw badRequest('This document is larger than 25 MB. Share it from Documents instead.');
  const file = await keepFile(ctx.agency.id, { name: doc.name, mime: doc.mime, data: await readBlob(ctx.agency.id, doc.sha256), object: 'conversation', recordId: input.threadId ?? null, uploadedBy: ctx.user.id, description: doc.member_id ? `member:${doc.member_id}` : `document:${doc.id}` });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'document', recordId: doc.id, recordLabel: doc.number, summary: 'Attached a copy to a message', ip: ctx.ip, userAgent: ctx.userAgent });
  return file;
}

/** Files what somebody sent into Documents, on the member the conversation is about when there is one. */
export async function fileToDocuments(ctx: Ctx, input: { messageId: string; fileId: string; name?: string | null; category?: string | null; memberId?: string | null; folderId?: string | null }): Promise<{ id: string; name: string }> {
  const { message, thread } = await messageFor(ctx, input.messageId, 'view'); const { fileId } = input;
  if (!message.attachments.some((a) => a.id === fileId)) throw notFound('File'); const [file] = await filesById(ctx.agency.id, [fileId]); if (!file) throw notFound('File');
  const memberId = input.memberId === undefined ? thread.member_id : input.memberId;
  if (memberId && memberId !== thread.member_id && !(await query(`select 1 from msg_thread_link where thread_id = $1 and object = 'member' and record_id = $2`, [thread.id, memberId])).length) throw fieldError('memberId', 'Link the conversation to this member first.');
  const doc = await createDocumentFromBuffer(ctx, await fileBytes(file), { name: input.name?.trim() || file.name, mime: file.mime, memberId, category: input.category ?? null, folderId: input.folderId ?? null, description: `From ${message.author_name ?? 'a message'}, ${whenOf(ctx, message.created_at)}`, source: 'message', links: [{ object: 'conversation', recordId: thread.id }] });
  await addEvent(ctx.agency.id, thread.id, `${ctx.user.name} saved ${file.name} to Documents.`, { id: ctx.user.id, name: ctx.user.name });
  return { id: doc.id, name: doc.name };
}

const encoded = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const wrapped = (b: Buffer) => b.toString('base64').replace(/(.{76})/g, '$1\r\n');
/** The message as a mail file (.eml) that other mail programs open. */
export async function mailFile(ctx: Ctx, messageId: string): Promise<{ name: string; data: Buffer }> {
  const { message: m, thread } = await messageFor(ctx, messageId, 'view'); if (m.channel !== 'email') throw badRequest('Only an email can be saved as a mail file.');
  const line = (name: string, value: string | null | undefined) => (value ? `${name}: ${value.replace(/[\r\n]+/g, ' ')}\r\n` : '');
  const list = (people: Array<{ name: string | null; address: string }>) => people.map((p) => (p.name && p.name !== p.address ? `${encoded(p.name.replace(/["<>]/g, ''))} <${p.address}>` : p.address)).join(', ');
  const edge = `=_${m.id.replaceAll('-', '')}`; const files = await filesById(ctx.agency.id, m.attachments.map((a) => a.id));
  const words = (m.direction === 'out' ? m.outside_body ?? m.body : m.body) + (m.quoted ? `\n\n${docText(m.quoted)}` : '');
  let out = line('From', m.direction === 'in' ? list([{ name: m.author_name, address: m.from_address ?? '' }]) : `${encoded(ctx.agency.name.replace(/["<>]/g, ''))} <not-shown@invalid>`) + line('To', [m.to_address, list(m.cc.filter((c) => c.to))].filter(Boolean).join(', ')) + line('Cc', list(m.cc.filter((c) => !c.to))) + line('Subject', encoded(m.subject ?? thread.subject)) + line('Date', new Date(m.created_at).toUTCString().replace('GMT', '+0000'))
    + line('Message-ID', typeof m.meta.provider_id === 'string' && m.meta.provider_id.startsWith('<') ? m.meta.provider_id : null) + `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${edge}"\r\n\r\n--${edge}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrapped(Buffer.from(words, 'utf8'))}\r\n`;
  for (const f of files) out += `--${edge}\r\nContent-Type: ${f.mime.replace(/[\r\n"]/g, '')}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(f.name)}\r\n\r\n${wrapped(await fileBytes(f))}\r\n`;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'conversation', recordId: thread.id, recordLabel: thread.subject, summary: 'Downloaded an email as a mail file', ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `${(m.subject ?? 'Email').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 80) || 'Email'}.eml`, data: Buffer.from(`${out}--${edge}--\r\n`, 'utf8') };
}
