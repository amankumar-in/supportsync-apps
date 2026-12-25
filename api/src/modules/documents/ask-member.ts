// Asking a member for a document (DocuSign's supplemental documents, SimplePractice's document requests). It is a to-do of the member: on
// the member website when they use it, and by a private upload link when they do not. Whatever way the file comes, it answers the same
// to-do and waits in the same place for staff to check it.
import { refusePastDue } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { button, mailIn, small } from '../messaging/mail.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { sendToPerson } from '../messaging/send.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { sensitiveEpisodes } from '../members/episode-privacy.js';
import { createDocument, type DocumentRow } from './files.js';
import { createPublicLink } from './sharing.js';

const LINK_DAYS = 14;

export async function askForDocument(ctx: Ctx, i: { member_id: string; title: string; detail?: string | null; due_on?: string | null; episode_id?: string | null; send_link: 'none' | 'sms' | 'email' | 'show' }) {
  await getRecord(ctx, 'member', i.member_id); refusePastDue(ctx, i.due_on);
  const { createTodo } = await import('../portal/service.js');
  const todo = await createTodo(ctx, i.member_id, { kind: 'upload', title: i.title, detail: i.detail, due_on: i.due_on, episode_id: i.episode_id });
  if (i.send_link === 'none') return { todo_id: todo.id, sent: false, problem: null, path: null };
  const link = await createPublicLink(ctx, { kind: 'request', target: { type: 'member', id: i.member_id }, title: i.title, days: LINK_DAYS, todoId: todo.id });
  if (i.send_link === 'show') return { todo_id: todo.id, sent: false, problem: null, path: link.path };
  const url = `${publicBaseUrl()}${link.path}`;
  // The message does not say which document: whoever holds the phone would read it.
  const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId: i.member_id }, channel: i.send_link, use: 'document_request', about: { object: 'member', id: i.member_id },
    words: { en: `Please send us a document: ${url}`, es: `Por favor envíenos un documento: ${url}` }, subject: { en: 'A document we need from you', es: 'Un documento que necesitamos de usted' },
    mail: { en: mailIn('en', 'Please send us a document', `${ctx.agency.name} needs a document from you. You can take a photo of it or upload a file.`, button('Send document', url, true), small(`This link works for ${count(LINK_DAYS, 'day')}.`), 'Questions about it? Please call us.'),
      es: mailIn('es', 'Por favor envíenos un documento', `${ctx.agency.name} necesita un documento de usted. Puede tomarle una foto o subir un archivo.`, button('Enviar documento', url, true), small(`Este enlace funciona durante ${LINK_DAYS} días.`), '¿Tiene preguntas? Llámenos.') } });
  // The link does the asking, so nobody has to call. When it could not go, the task to ask stays.
  if (answer.sent) await closeTask(ctx, `todo:${todo.id}:ask`);
  return { todo_id: todo.id, sent: answer.sent, problem: answer.sent ? null : answer.reasons.join(' '), path: answer.sent ? null : link.path };
}

export interface Asked { member_id: string; title: string; episode_id: string | null; private: boolean }
/** What a link asks for. A paper about a sensitive episode, or for a young person who consented alone, is as private as that. */
export async function askedFor(ctx: Ctx, todoId: string): Promise<Asked | null> {
  const [t] = await query<{ member_id: string; title: string; episode_id: string | null; only_member: boolean }>(`select member_id, title, episode_id, only_member from portal_todo where id = $1 and agency_id = $2`, [todoId, ctx.agency.id]);
  return t ? { member_id: t.member_id, title: t.title, episode_id: t.episode_id, private: t.only_member || Boolean(t.episode_id && (await sensitiveEpisodes(ctx.agency.id, t.member_id)).has(t.episode_id)) } : null;
}
/** Filed the way the member website files it: by the product, because whoever sent the link may not have the case open now. */
export async function fileAnswer(ctx: Ctx, asked: Asked, file: { name: string; mime: string; sha256: string; size: number }): Promise<DocumentRow> {
  const { portalCtx } = await import('../portal/service.js');
  return createDocument(portalCtx(ctx.agency, 'Upload link', ctx.ip, ctx.user.id, ['document.view', 'member.view', 'phi.sensitive']), {
    ...file, memberId: asked.member_id, source: 'member_supplied', description: `Sent in for: ${asked.title}`, tags: ['member reported'], sensitive: asked.private,
    links: [{ object: 'member', recordId: asked.member_id }, ...(asked.episode_id ? [{ object: 'episode', recordId: asked.episode_id }] : [])],
  });
}

/** A file came in through the link of a request: the to-do is answered, and somebody checks it as if it came from the member website. */
export async function answerFromLink(ctx: Ctx, todoId: string, file: { name: string; mime: string; size: number; sha256: string; document_id: string }): Promise<void> {
  const [todo] = await query<{ title: string; member_id: string; episode_id: string | null }>(
    `update portal_todo set status = 'reported', response = $3, responded_at = $4, responded_as = 'member', responded_name = 'Upload link', return_reason = null, updated_at = $4 where id = $1 and agency_id = $2 and status in ('open', 'returned', 'call_requested') returning title, member_id, episode_id`, [todoId, ctx.agency.id, JSON.stringify({ file }), now()]);
  // Answered before, or canceled: the file is on the member's documents all the same.
  if (!todo) return;
  for (const work of [`todo:${todoId}:call`, `todo_overdue:${todoId}`, `todo:${todoId}:ask`]) await closeTask(ctx, work);
  await createTask(ctx, { subject: `Check what the member sent for “${todo.title}”`, description: 'Verify it on the member’s record, or return it with the reason.', assignee_id: ctx.user.id, member_id: todo.member_id, episode_id: todo.episode_id, source: 'Member website', source_key: `todo:${todoId}:check` });
}

defineAction({
  name: 'request_member_document', title: 'Ask a member for a document', effect: 'final', permission: ['document.create', 'member.view'], description: 'Asks the member to send a document: a to-do on the member website, and for a member who does not use it a private upload link by text or email.',
  input: z.object({
    member_id: z.string().uuid().describe('The member.'), title: z.string().trim().min(1, 'Document is required.').max(160).describe('What to send, in words the member understands, for example Send a photo of your ID.'), detail: z.string().trim().max(2000).nullable().optional().describe('A short note for the member.'),
    due_on: z.iso.date().nullable().optional().describe('Due date.'), episode_id: z.string().uuid().nullable().optional().describe('The episode it is for.'),
    send_link: z.enum(['none', 'sms', 'email', 'show']).default('none').describe('none: member website only. sms or email: send a private upload link. show: give the link to staff to hand over.'),
  }),
  run: (ctx, i) => { if (!i.title) throw badRequest('Document is required.'); return askForDocument(ctx, i); },
});
