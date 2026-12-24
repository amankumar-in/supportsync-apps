// Named actions around writing: drafts, taking a message back, sending it at another time, forwarding, and files from and to Documents.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { disclosureCategories } from '../clinical/rules.js';
import { listDrafts, removeDraft, saveDraft } from './drafts.js';
import { attachDocument, fileToDocuments, forwardMessage } from './forward.js';
import { callAboutMessage, reschedule, takeBack, threadFor } from './service.js';
import { visibleIds } from '../../platform/engine.js';
import { normalizeAddress, peopleOnAddress } from './people.js';
import { audit } from '../../platform/audit.js';

const uuid = z.string().uuid(); const edit = ['conversation.edit'];
export const copyShape = z.object({ object: z.enum(['member', 'member_contact', 'contact', 'lead']).optional(), id: uuid.optional(), userId: z.string().max(80).optional(), address: z.string().max(200).optional(), name: z.string().max(160).optional() });

defineAction({
  name: 'save_message_draft', title: 'Save draft', effect: 'draft', permission: edit, description: 'Saves what a person is writing in a conversation, or a new message. Sends nothing. A shared draft can be finished by a teammate.',
  input: z.object({
    id: uuid.nullish().describe('The draft to save over.'), thread_id: uuid.nullish().describe('The conversation it answers; empty for a new message.'), content: z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 400_000, 'This draft is too long.').describe('The words, subject, recipients and files as the screen holds them.'),
    version: z.number().int().nullish().describe('The version that was opened, so that a teammate’s newer words are not lost.'), shared: z.boolean().optional().describe('Let teammates who can open the conversation finish it.'),
  }), run: (ctx, i) => saveDraft(ctx, { id: i.id, threadId: i.thread_id, content: i.content, version: i.version, shared: i.shared }),
});
defineAction({ name: 'delete_message_draft', title: 'Discard message draft', effect: 'change', permission: edit, description: 'Deletes a draft that was not sent.', input: z.object({ id: uuid.describe('The draft.') }), run: async (ctx, i) => { await removeDraft(ctx, i.id); return { ok: true }; } });
defineAction({ name: 'list_message_drafts', title: 'List drafts', effect: 'read', permission: ['conversation.view'], description: 'Lists the drafts of the current user and the shared drafts of conversations they can open.', input: z.object({}), run: async (ctx) => ({ drafts: await listDrafts(ctx) }) });
defineAction({ name: 'take_back_message', title: 'Undo send', effect: 'change', permission: edit, description: 'Takes back a text or email that has not left yet and returns its words for editing.', input: z.object({ message_id: uuid.describe('The message.') }), run: (ctx, i) => takeBack(ctx, i.message_id) });
defineAction({
  name: 'who_uses_address', title: 'Who else uses this number', effect: 'read', permission: ['member.view', 'member_contact.view', 'contact.view', 'lead.view'],
  description: 'Says whether a phone number or email address already stands on another record. Names only the records the current user may open; the others are counted.',
  input: z.object({ channel: z.enum(['sms', 'email']).describe('sms for a phone number, email for an email address.'), address: z.string().min(3).max(200).describe('The number or address.'), id: uuid.nullish().describe('The record being edited, which is left out.') }),
  run: async (ctx, i) => {
    const address = normalizeAddress(i.channel, i.address); if (!address) return { people: [], more: 0 };
    const found = new Map((await peopleOnAddress(ctx.agency.id, i.channel, address)).filter((p) => p.id !== i.id).map((p) => [p.id, p])); const people: Array<{ object: string; id: string; name: string }> = [];
    for (const object of new Set([...found.values()].map((p) => p.object))) { if (!ctx.can(`${object}.view`)) continue; const mine = [...found.values()].filter((p) => p.object === object); const seen = await visibleIds(ctx, object, mine.map((p) => p.id)); people.push(...mine.filter((p) => seen.has(p.id)).map((p) => ({ object: p.object, id: p.id, name: p.name }))); }
    return { people: people.slice(0, 5), more: found.size - Math.min(people.length, 5) };
  },
});
defineAction({ name: 'call_instead_of_message', title: 'Create a call task', effect: 'change', permission: edit, description: 'For a text or email that failed or was stopped: makes one task to call the person today, with the number, the hours, voicemail and language.', input: z.object({ message_id: uuid.describe('The message that did not arrive.'), not_told: z.boolean().optional().describe('True for a secure message that was sent while no text or email could tell the person that it waits.') }), run: (ctx, i) => (i.not_told ? callAboutMessage(ctx, i.message_id, 'No text or email could tell the person that a secure message waits', true) : callAboutMessage(ctx, i.message_id)) });
defineAction({
  name: 'reschedule_message', title: 'Change send time', effect: 'final', permission: edit, description: 'Moves a waiting text or email to another time, or sends it now when no time is given. The sending rules are checked again when it leaves.',
  input: z.object({ message_id: uuid.describe('The message.'), send_at: z.string().nullable().describe('When to send it, as an ISO time. Empty sends it now.') }), run: async (ctx, i) => ({ ok: true, ...(await reschedule(ctx, i.message_id, i.send_at)) }),
});
defineAction({
  name: 'forward_message', title: 'Forward', effect: 'final', permission: edit, description: 'Sends a message of a conversation on by email to a contact, lead or helper. When the conversation is about a member, consent is checked and the disclosure is recorded.',
  input: z.object({
    message_id: uuid.describe('The message to pass on.'), to: copyShape.describe('Who gets it: object and id of the person, or an email address on file.'), subject: z.string().max(200).nullish().describe('Subject.'), body: z.string().max(20000).nullish().describe('Words above the forwarded message.'), doc: z.unknown().optional().describe('The same words with formatting.'),
    file_ids: z.array(uuid).max(20).optional().describe('Files of the message that go with it.'), purpose: z.string().max(60).nullish().describe('Purpose of the disclosure (member conversations).'), purpose_detail: z.string().max(300).nullish().describe('More about the purpose.'),
    categories: z.array(z.enum(disclosureCategories)).optional().describe('Information shared (member conversations).'), as_attachment: z.boolean().optional().describe('Attach the original email as a file instead of quoting it.'), dry_run: z.boolean().optional().describe('Only check and show the email.'),
  }), run: (ctx, i) => forwardMessage(ctx, { asAttachment: i.as_attachment, messageId: i.message_id, to: i.to, subject: i.subject, body: i.body, doc: i.doc, fileIds: i.file_ids, purpose: i.purpose, purposeDetail: i.purpose_detail, categories: i.categories, dryRun: i.dry_run }),
});
defineAction({ name: 'attach_document_to_message', title: 'Attach from Documents', effect: 'draft', permission: edit, description: 'Puts a copy of a document on a message being written.', input: z.object({ document_id: uuid.describe('The document.'), thread_id: uuid.nullish().describe('The conversation; empty for a new message.') }), run: (ctx, i) => attachDocument(ctx, { documentId: i.document_id, threadId: i.thread_id }) });
defineAction({
  name: 'save_message_file', title: 'Save to Documents', effect: 'change', permission: ['conversation.view', 'document.create'], description: 'Files an attachment of a message in Documents, on the member the conversation is about.',
  input: z.object({ message_id: uuid.describe('The message.'), file_id: uuid.describe('The file.'), name: z.string().max(200).nullish().describe('Name in Documents.'), category: z.string().max(60).nullish().describe('Document category.'), member_id: uuid.nullable().optional().describe('The member it belongs to; empty files it on nobody.'), folder_id: uuid.nullish().describe('Folder.') }),
  run: (ctx, i) => fileToDocuments(ctx, { messageId: i.message_id, fileId: i.file_id, name: i.name, category: i.category, memberId: i.member_id, folderId: i.folder_id }),
});
defineAction({
  name: 'record_conversation_print', title: 'Record a print', effect: 'change', permission: ['conversation.view'], description: 'Writes in the audit trail that a conversation was printed.', input: z.object({ thread_id: uuid.describe('The conversation.') }),
  run: async (ctx, i) => { const thread = await threadFor(ctx, i.thread_id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'conversation', recordId: thread.id, recordLabel: thread.subject, summary: 'Printed a conversation', ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true }; },
});
