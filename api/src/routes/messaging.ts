// Communications: the shared inbox, sending rules, templates, broadcasts, staff chat, the
// notification centre, and the connections that carry texts and email. See docs/api/messaging.md.
import { incomingFile } from '../modules/documents/uploads.js';
import { markTaken, REPEATED, takenBefore } from '../modules/integrations/repeated-calls.js';
import { heldKeys } from '../platform/by-role.js';
import { assertOurs } from '../platform/ours.js';
import { assertClean } from '../modules/documents/storage.js';
import { settingWords } from '../lib/words.js';
import { inOrder, ruleOf, stillOpen } from '../modules/messaging/notice-view.js';
import '../modules/messaging/notice-actions.js';
import { messageFigures } from '../modules/messaging/figures.js';
import { outNow } from '../modules/tasks/away.js';
import { OPEN_TASK } from '../modules/tasks/standing.js';
import { quietHours } from '../modules/messaging/rules.js';
import { discreetMembers } from '../modules/messaging/discreet.js';
import { agencyForIntake, takeIntakeMail } from '../modules/crm/intake-email.js';
import '../modules/messaging/agreement-actions.js';
import '../modules/messaging/number-actions.js';
import { limitTries } from '../lib/tries.js';
import '../modules/messaging/domain-actions.js';
import { noteReached } from '../modules/messaging/own-domain.js';
import '../modules/messaging/member-files.js';
import '../modules/messaging/mailboxes.js';
import '../modules/messaging/calls.js';
import '../modules/messaging/outside-summary.js';
import { openSecureEmail, secureFile, secureShape } from '../modules/messaging/secure-email.js';
import { textNumbers } from '../modules/messaging/numbers.js';
import { noteBadSignature, receiveText } from '../modules/messaging/text-in.js';
import '../modules/messaging/template-versions.js';
import '../modules/messaging/text-details.js';
import { droppedConnections } from '../modules/messaging/connections.js';
import '../modules/messaging/private-mail.js';
import { copyShape } from '../modules/messaging/email-actions.js';
import { receiveEmail } from '../modules/messaging/email-in.js';
import { readAddress } from '../modules/messaging/email.js';
import { mailFile } from '../modules/messaging/forward.js';
import { cleanDoc, docText, readEmailHtml } from '../modules/messaging/rich-text.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { across, enterAgency, inAgency } from '../db/scope.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember } from '../lib/context.js';
import { officeView } from '../modules/documents/preview.js';
import { badRequest, fieldError, forbidden, notFound, HttpError } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { lookupSearch, visibleIds } from '../platform/engine.js';
import { channelOf, channelsOf } from '../modules/messaging/channel.js';
import { fetchReceivedEmail, fetchReceivedFiles, validSvixSignature, validTwilioSignature, validZeptoSignature, zeptoNotices } from '../modules/messaging/adapters.js';
import { AUDIENCES, cancelBroadcast, LIST_FIELDS, previewBroadcast, startBroadcast } from '../modules/messaging/broadcast.js';
import * as chat from '../modules/messaging/chat.js';
import { NOTICE_FILTERS, noticeList } from '../modules/messaging/notice-list.js';
import { pushWords, USUAL_PUSH } from '../modules/messaging/template-tools.js';
import { notificationEvents, prefFor, pushConfigured, vapid } from '../modules/messaging/notify.js';
import { loadPerson, MERGE_FIELDS, normalizeAddress, peopleOnAddress, PERSON_OBJECTS } from '../modules/messaging/people.js';
import { mergeFieldsIn, smsSegments, TOPICS, TOPIC_KEYS, type Topic } from '../modules/messaging/rules.js';
import { deliverDue, recordDeliveryStatus, recordMailNotice, startSender, stopSender } from '../modules/messaging/sender.js';
import { checkedHours } from '../modules/messaging/hours.js';
import * as svc from '../modules/messaging/service.js';
import { keepFile, refusedFile, sendUpload, fileBytes } from '../modules/messaging/files.js';
import type { Ctx } from '../lib/context.js';
import { recordSetupChange, registerSetupItem } from '../platform/setup-history.js';
import { DEFAULT_SETTINGS, type MessagingSettings, messagingSettings, UNDO_CHOICES, saveMessagingSettings, saveUserSetting, userSetting } from '../modules/messaging/settings.js';

// The rules of the inbox in the setup history.
registerSetupItem({ kind: 'inbox_rule', label: 'Inbox rule', permission: 'setup.customize' });

const uuid = z.string().uuid();
const channelEnum = z.enum(['secure', 'sms', 'email', 'note']);
const purposeEnum = z.enum(['operational', 'action_prompt', 'secure_prompt', 'sensitive']);
const attachmentList = z.array(z.object({ id: uuid, name: z.string().max(255), mime: z.string().max(120).optional(), size: z.number().optional() })).max(20);
const personRef = z.object({ object: z.string().optional(), id: uuid.optional(), userId: z.string().optional(), address: z.string().max(200).optional(), name: z.string().max(120).optional(), /** In the To line instead of Cc. */ to: z.boolean().optional() });
const patchSchema = z.object({
  status: z.enum(['open', 'pending', 'closed']).optional(), assigneeId: z.string().nullable().optional(), queueId: uuid.nullable().optional(), priority: z.string().max(30).optional(),
  tags: z.array(z.string().max(40)).max(30).optional(), addTags: z.array(z.string().max(40)).max(30).optional(), removeTags: z.array(z.string().max(40)).max(30).optional(),
  snoozedUntil: z.string().nullable().optional(), subject: z.string().max(200).optional(), category: z.string().max(60).nullable().optional(), sensitive: z.boolean().optional(), repliesOff: z.boolean().optional(),
  episodeId: uuid.nullable().optional(), custom: z.record(z.string(), z.unknown()).optional(), spam: z.boolean().optional(), trash: z.boolean().optional(), blockSender: z.boolean().optional(),
});
const listSchema = z.object({
  view: z.enum(svc.VIEWS).optional(), q: z.string().max(300).optional(), status: z.string().optional(), assigneeId: z.string().nullable().optional(), queueId: uuid.optional(), tag: z.string().optional(), channel: z.string().optional(),
  priority: z.string().optional(), category: z.string().optional(), memberId: uuid.optional(), linkedObject: z.string().optional(), linkedId: uuid.optional(), unread: z.boolean().optional(),
  sort: z.enum(['newest', 'oldest', 'due', 'waiting']).optional(), page: z.number().int().min(1).optional(), pageSize: z.number().int().min(1).max(100).optional(),
});
const sendSchema = z.object({
  channel: channelEnum, body: z.string().max(20000).optional(), subject: z.string().max(200).nullable().optional(), templateId: uuid.nullable().optional(), purpose: purposeEnum.optional(), participantId: uuid.nullable().optional(),
  urgentReason: z.string().max(300).nullable().optional(), attachments: attachmentList.optional(), scheduledAt: z.string().nullable().optional(), snoozeUntil: z.string().nullable().optional(), signatureName: z.string().max(40).nullable().optional(), secure: secureShape.optional(), fromQueueId: z.string().uuid().nullable().optional(), thenStatus: z.enum(['open', 'pending', 'closed']).nullable().optional(),
  promptBy: z.enum(['auto', 'sms', 'email']).nullable().optional(), dryRun: z.boolean().optional(), doc: z.unknown().optional(), cc: z.array(copyShape).max(20).optional(), bcc: z.array(copyShape).max(20).optional(), filesChecked: z.boolean().optional(), undo: z.boolean().optional(), draftId: uuid.nullable().optional(),
});

export async function messagingRoutes(app: FastifyInstance) {
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') {
    startSender(app.log);
    app.addHook('onClose', async () => stopSender());
  }

  // ----- Everything the inbox needs to start -----
  app.get('/api/messaging/bootstrap', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'conversation.view');
    await svc.ensureDefaults(ctx.agency.id, ctx.user.id);
    const [counts, queues, templates, mine, tags, chatUnread] = await Promise.all([
      svc.viewCounts(ctx),
      query(`select id, name, description, member_ids, assignment_method, first_response_minutes, max_open_per_person, categories, is_default, active, email_address, from_name, office_hours, after_hours_template_id, next_response_minutes, email_signature, case when $2::boolean then role_access end as role_access, exists (select 1 from unnest($3::text[]) k where role_access ->> k = 'manage') as manages from o_message_queue where agency_id = $1 and deleted_at is null order by is_default desc, name`, [ctx.agency.id, ctx.can('message_queue.edit'), heldKeys(ctx)]),
      svc.templatesFor(ctx.agency.id, ctx.user.id),
      userSetting(ctx.agency.id, ctx.user.id),
      query<{ tag: string }>(`select distinct unnest(tags) as tag from o_conversation where agency_id = $1 and deleted_at is null order by 1 limit 200`, [ctx.agency.id]),
      chat.chatUnread(ctx),
    ]);
    return {
      counts, queues, templates: templates.filter((t) => t.active !== false), tags: tags.map((t) => t.tag), settings: messagingSettings(ctx.agency), connections: await channelsOf(ctx.agency.id), dropped: await droppedConnections(ctx.agency.id),
      broadcastFields: LIST_FIELDS, mergeFields: MERGE_FIELDS, roles: ctx.can('setup.customize') ? await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]) : [], me: { signature: mine.signature, signatureDoc: mine.signature_doc, replySignatureDoc: mine.reply_signature_doc, undoSeconds: mine.undo_seconds, outOfOffice: mine.out_of_office }, chatUnread, devTools: env.NODE_ENV !== 'production',
    };
  });

  app.get('/api/messaging/figures', async (request) => {
    const ctx = await requireMember(request);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }).parse(request.query);
    return messageFigures(ctx, days);
  });

  // The start page of an agency's own address asks whose it is, and the check in Admin opens it to see that the address leads here.
  app.get('/api/public/own-address', async (request, reply) => { limitTries(request, 'own-address', 60); reply.header('cache-control', 'no-store'); return noteReached((request.headers.host ?? '').toLowerCase().replace(/:443$/, '')); });
  app.get('/api/messaging/counts', async (request) => {
    const ctx = await requireMember(request);
    await chat.markPresent(ctx);
    if (!ctx.can('conversation.view')) return { counts: null, chatUnread: await chat.chatUnread(ctx) };
    return { counts: await svc.viewCounts(ctx), chatUnread: await chat.chatUnread(ctx) };
  });

  // ----- Conversations -----
  app.post('/api/messaging/threads/query', async (request) => {
    const ctx = await requireMember(request);
    return svc.listThreads(ctx, listSchema.parse(request.body ?? {}));
  });

  app.post('/api/messaging/threads', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({
      subject: z.string().max(200).optional(), person: personRef.nullable().optional(), memberId: uuid.nullable().optional(), linked: z.object({ object: z.string(), id: uuid }).nullable().optional(), queueId: uuid.nullable().optional(),
      assigneeId: z.string().nullable().optional(), category: z.string().nullable().optional(), priority: z.string().optional(), sensitive: z.boolean().optional(), tags: z.array(z.string().max(40)).optional(), message: sendSchema.optional(),
    }).parse(request.body);
    // The conversation is named after its first email, unless the person named it.
    const thread = await svc.createThread(ctx, { ...body, subject: body.subject?.trim() || (body.message?.channel === 'email' && !body.sensitive && body.message.subject?.trim()) || undefined });
    // A first message the rules refuse leaves no empty conversation behind: the person sees why and can change it.
    const discard = () => query(`update o_conversation set deleted_at = $2 where id = $1`, [thread.id, now()]);
    let result: Awaited<ReturnType<typeof svc.sendMessage>> | null = null;
    try { result = body.message ? await svc.sendMessage(ctx, thread.id, body.message) : null; }
    catch (error) { await discard(); throw error; }
    if (result?.outcome === 'blocked') {
      await discard();
      reply.code(200);
      return { id: null, result };
    }
    reply.code(201);
    return { id: thread.id, result };
  });

  /** For a new message (Front-style compose): which channels can reach this person right now, and why not. */
  app.post('/api/messaging/compose/options', async (request) => {
    const ctx = await requireMember(request);
    const { person } = z.object({ person: personRef }).parse(request.body);
    return svc.composeOptions(ctx, person);
  });

  app.get<{ Params: { id: string } }>('/api/messaging/threads/:id', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Conversation');
    const detail = await svc.threadDetail(ctx, request.params.id);
    if (detail.thread.member_id) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'conversation', recordId: detail.thread.id, recordLabel: detail.thread.subject, ip: ctx.ip, userAgent: ctx.userAgent });
    return detail;
  });

  app.get<{ Params: { id: string } }>('/api/messaging/threads/:id/colleagues', async (request) => {
    const ctx = await requireMember(request); const thread = await svc.threadFor(ctx, request.params.id, 'view');
    return { ids: await svc.whoMayJoin(ctx, thread.member_id) };
  });

  app.patch<{ Params: { id: string } }>('/api/messaging/threads/:id', async (request) => {
    const ctx = await requireMember(request);
    await svc.updateThread(ctx, request.params.id, patchSchema.parse(request.body));
    return { ok: true };
  });

  app.post('/api/messaging/threads/bulk', async (request) => {
    const ctx = await requireMember(request);
    // Either the chosen conversations, or every one that a view or search finds.
    const body = z.object({ ids: z.array(uuid).max(200).optional(), matching: listSchema.optional(), patch: patchSchema.extend({ read: z.boolean().optional() }) }).parse(request.body);
    const ids = body.matching ? await svc.matchingIds(ctx, body.matching) : body.ids ?? []; if (!ids.length) throw badRequest('Choose at least one conversation.');
    return svc.bulkUpdate(ctx, ids, body.patch);
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/messages', async (request) => {
    const ctx = await requireMember(request);
    return svc.sendMessage(ctx, request.params.id, sendSchema.parse(request.body));
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/read', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ read: z.boolean().default(true) }).parse(request.body ?? {});
    await svc.markRead(ctx, request.params.id, body.read);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/presence', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ state: z.enum(['viewing', 'replying', 'left']) }).parse(request.body);
    await svc.threadFor(ctx, request.params.id);
    await svc.setPresence(ctx, request.params.id, body.state);
    const others = await query(`select user_id, user_name, state, at from msg_presence where thread_id = $1 and user_id <> $2 and at > $3`, [request.params.id, ctx.user.id, new Date(now().getTime() - 30_000)]);
    return { others };
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/participants', async (request) => {
    const ctx = await requireMember(request);
    const body = personRef.parse(request.body);
    const thread = await svc.threadFor(ctx, request.params.id, 'edit');
    const existing = await svc.participantsOf(thread.id);
    if (body.userId) await svc.assertMayJoin(ctx.agency.id, body.userId, thread.member_id);
    const participant = await svc.addParticipant(ctx.agency.id, thread.id, body, { primary: !body.userId && !existing.some((p) => p.kind !== 'staff') });
    await svc.addEvent(ctx.agency.id, thread.id, `${ctx.user.name} added ${participant.name} to this conversation.`, { id: ctx.user.id, name: ctx.user.name });
    return participant;
  });

  app.delete<{ Params: { id: string; pid: string } }>('/api/messaging/threads/:id/participants/:pid', async (request, reply) => {
    const ctx = await requireMember(request);
    const thread = await svc.threadFor(ctx, request.params.id, 'edit');
    const removed = await query<{ name: string }>(`delete from msg_participant where id = $1 and thread_id = $2 returning name`, [request.params.pid, thread.id]);
    if (removed[0]) await svc.addEvent(ctx.agency.id, thread.id, `${ctx.user.name} removed ${removed[0].name} from this conversation.`, { id: ctx.user.id, name: ctx.user.name });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/links', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ object: z.string().max(60), id: uuid }).parse(request.body);
    await svc.linkThread(ctx, request.params.id, body.object, body.id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string; object: string; recordId: string } }>('/api/messaging/threads/:id/links/:object/:recordId', async (request, reply) => {
    const ctx = await requireMember(request);
    await svc.unlinkThread(ctx, request.params.id, request.params.object, request.params.recordId);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/merge', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ sourceIds: z.array(uuid).min(1).max(20) }).parse(request.body);
    await svc.mergeThreads(ctx, request.params.id, body.sourceIds);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/member-todo', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ kind: z.enum(['upload', 'answer', 'confirm', 'review']), title: z.string().min(1).max(160), question: z.string().max(1000).nullable().optional(), detail: z.string().max(2000).nullable().optional(), due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).parse(request.body);
    reply.code(201);
    return svc.todoFromThread(ctx, request.params.id, body);
  });

  app.post<{ Params: { id: string } }>('/api/messaging/threads/:id/task', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ messageId: uuid.nullable().optional(), subject: z.string().max(200).optional(), type: z.string().max(40).optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), assigneeId: z.string().nullable().optional(), priority: z.string().nullable().optional() }).parse(request.body ?? {});
    const task = await svc.convertToTask(ctx, request.params.id, body);
    reply.code(201);
    return { id: task.id, subject: task.subject };
  });

  app.post<{ Params: { id: string } }>('/api/messaging/messages/:id/cancel', async (request) => {
    const ctx = await requireMember(request);
    await svc.cancelMessage(ctx, request.params.id);
    return { ok: true };
  });

  /** Tries again to deliver a message that failed (the rules run again first). */
  app.post<{ Params: { id: string } }>('/api/messaging/messages/:id/retry', async (request) => {
    const ctx = await requireMember(request);
    const [message] = await query<{ thread_id: string; status: string; outbox_id: string | null }>(`select thread_id, status, outbox_id from msg_message where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!message) throw notFound('Message');
    await svc.threadFor(ctx, message.thread_id, 'edit');
    if (message.status !== 'failed' || !message.outbox_id) throw badRequest('You can retry only messages that weren’t delivered.');
    await query(`update outbox_message set status = 'queued', attempts = 0, next_attempt_at = $2, error = null where id = $1`, [message.outbox_id, now()]);
    await query(`update msg_message set status = 'queued', reasons = '[]' where id = $1`, [request.params.id]);
    return { ok: true };
  });

  // ----- People to write to -----
  app.get('/api/messaging/people', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'conversation.view');
    const { q } = z.object({ q: z.string().max(100).default('') }).parse(request.query);
    const labels: Record<string, string> = { member: 'Members', member_contact: 'Family and helpers', contact: 'Contacts', lead: 'Leads' };
    const groups = [];
    for (const object of PERSON_OBJECTS) {
      if (!ctx.can(`${object}.view`)) continue;
      const results = await lookupSearch(ctx, object, q, 8, [], false);
      if (results.length) groups.push({ object, label: labels[object], results });
    }
    return { groups };
  });

  app.get<{ Params: { object: string; id: string } }>('/api/messaging/log/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    return svc.communicationLog(ctx, request.params.object, request.params.id);
  });

  app.post('/api/messaging/verify', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ object: z.enum(['member', 'member_contact', 'contact', 'lead']), id: uuid, channel: z.enum(['sms', 'email']), verified: z.boolean(), how: z.string().max(200).nullable().optional() }).parse(request.body);
    await svc.setVerified(ctx, body);
    return { ok: true };
  });

  /** Staff record an opt-out or opt-in a person asked for by phone or in person. */
  app.post('/api/messaging/opt-out', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'conversation.edit');
    const body = z.object({ channel: z.enum(['sms', 'email']), address: z.string().max(200), optedOut: z.boolean(), method: z.enum(['voice', 'in_person', 'app', 'writing']).optional().describe('How the person said it. Needed for an opt-out.') }).parse(request.body);
    if (body.optedOut && !body.method) throw fieldError('method', 'Choose how the person said it.');
    const address = normalizeAddress(body.channel, body.address);
    if (!address) throw badRequest('Enter a 10-digit phone number or an email address.');
    if (body.channel === 'sms') await svc.applyKeyword(ctx.agency, address, body.optedOut ? 'stop' : 'start', body.optedOut ? 'STOP' : 'START', 'staff', ctx.user.id, { method: body.method });
    else await setEmailOptOut(ctx.agency.id, address, body.optedOut, 'staff', ctx.user.id, body.method);
    return { ok: true };
  });

  // ----- Templates -----
  app.get('/api/messaging/push-words', async (request) => { const ctx = await requireMember(request);
    // The browser's helper cannot say which agency it is for. Somebody who works at two gets the usual words, so that neither agency is named for the other.
    const [{ n }] = await across('sign-in', () => query<{ n: number }>(`select count(*)::int as n from membership where user_id = $1 and status = 'active'`, [ctx.user.id])) as [{ n: number }];
    return n > 1 ? USUAL_PUSH : pushWords(ctx.agency.id, ctx.user.id); });
  app.post('/api/messaging/templates/render', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'message_template.view');
    const body = z.object({ templateId: uuid.optional(), text: z.string().max(20000).optional(), person: z.object({ object: z.string(), id: uuid }).nullable().optional(), channel: z.enum(['sms', 'email', 'secure']).optional() }).parse(request.body);
    const person = body.person ? await loadPerson(ctx.agency.id, body.person.object, body.person.id) : null;
    const templates = await svc.templatesFor(ctx.agency.id, ctx.user.id);
    if (body.templateId) {
      const r = await svc.renderFor(ctx.agency, templates, body.templateId, person, { name: ctx.user.name, title: ctx.membership.title });
      return { templateId: r.template.id, name: r.template.name, language: r.template.language, purpose: r.template.purpose, channel: r.template.channel, approved: r.template.approved === true, usedFallback: r.usedFallback, documentIds: (r.template as { document_ids?: string[] | null }).document_ids ?? [], body: r.body, subject: r.subject, missing: r.missing, sms: smsSegments(r.body) };
    }
    return { fields: mergeFieldsIn(body.text ?? ''), sms: smsSegments(body.text ?? '') };
  });

  // ----- Rules for who gets new conversations -----
  app.get('/api/messaging/rules', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'conversation.view');
    return { rules: await query(`select id, name, position, active, "when", "then", matched_count, last_matched_at from msg_rule where agency_id = $1 order by position, created_at`, [ctx.agency.id]) };
  });
  const ruleFields = {
    name: z.string().trim().min(1, 'Name is required.').max(120), active: z.boolean(), position: z.number().int().min(0).max(1000),
    when: z.object({ trigger: z.enum(['new', 'every', 'unanswered', 'sent', 'assigned', 'tagged']).optional(), tags: z.array(z.string().max(40)).max(10).optional(), kinds: z.array(z.enum(['member', 'helper', 'contact', 'lead'])).max(4).optional(), fromTime: z.string().regex(/^\d\d:\d\d$/).nullable().optional(), toTime: z.string().regex(/^\d\d:\d\d$/).nullable().optional(), minutes: z.number().int().min(5).max(43200).nullable().optional(), fromContains: z.array(z.string().max(80)).max(20).optional(), subjectContains: z.array(z.string().max(80)).max(20).optional(), office: z.enum(['open', 'closed']).nullable().optional(), channels: z.array(z.string()).optional(), categories: z.array(z.string()).optional(), languages: z.array(z.string()).optional(), keywords: z.array(z.string().max(60)).max(20).optional(), hasMember: z.boolean().nullable().optional(), unmatched: z.boolean().nullable().optional() }),
    then: z.object({ assign: z.enum(['care_manager', 'user', 'queue']).nullable().optional(), userId: z.string().nullable().optional(), queueId: uuid.nullable().optional(), priority: z.string().nullable().optional(), tags: z.array(z.string().max(40)).max(10).optional(), replyTemplateId: uuid.nullable().optional(), replyMinutes: z.number().int().min(1).max(43200).nullable().optional() }),
  };
  // A change names only what it changes. Defaults belong to a new rule: in a change they would wipe the conditions that were not sent.
  const ruleChange = z.object(ruleFields).partial(); const newRule = z.object({ ...ruleFields, active: ruleFields.active.default(true), position: ruleFields.position.default(10), when: ruleFields.when.default({}), then: ruleFields.then.default({}) });
  const ruleOurs = async (ctx: Ctx, then: { userId?: string | null; queueId?: string | null; replyTemplateId?: string | null } | undefined) => { await assertOurs(ctx.agency.id, 'then.userId', 'user', then?.userId); await assertOurs(ctx.agency.id, 'then.queueId', 'message_queue', then?.queueId); await assertOurs(ctx.agency.id, 'then.replyTemplateId', 'message_template', then?.replyTemplateId); };
  const ruleHistory = (ctx: Ctx, id: string, name: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null) => recordSetupChange(ctx, { kind: 'inbox_rule', item: id, label: `Inbox rule: ${name}`, before, after });
  app.post('/api/messaging/rules', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = newRule.parse(request.body); await ruleOurs(ctx, body.then);
    const [row] = await query<{ id: string }>(`insert into msg_rule (agency_id, name, position, active, "when", "then", created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [ctx.agency.id, body.name, body.position, body.active, JSON.stringify(body.when), JSON.stringify(body.then), ctx.user.id, now()]);
    await ruleHistory(ctx, row!.id, body.name, null, body); reply.code(201);
    return row;
  });
  app.patch<{ Params: { id: string } }>('/api/messaging/rules/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = ruleChange.parse(request.body); await ruleOurs(ctx, body.then);
    const [current] = await query<{ name: string; position: number; active: boolean; when: object; then: object }>(`select name, position, active, "when", "then" from msg_rule where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!current) throw notFound('Rule');
    await query(`update msg_rule set name = $3, position = $4, active = $5, "when" = $6, "then" = $7 where id = $1 and agency_id = $2`,
      [request.params.id, ctx.agency.id, body.name ?? current.name, body.position ?? current.position, body.active ?? current.active, JSON.stringify(body.when ?? current.when), JSON.stringify(body.then ?? current.then)]);
    await ruleHistory(ctx, request.params.id, body.name ?? current.name, { ...current }, { ...current, ...body });
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/messaging/rules/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const [gone] = await query<{ name: string; position: number; active: boolean; when: object; then: object }>(`delete from msg_rule where id = $1 and agency_id = $2 returning name, position, active, "when", "then"`, [request.params.id, ctx.agency.id]); if (!gone) throw notFound('Rule');
    await ruleHistory(ctx, request.params.id, gone.name, { ...gone }, null);
    return reply.code(204).send();
  });

  // ----- Settings and connections -----
  app.get('/api/messaging/settings', async (request) => {
    const ctx = await requireMember(request);
    const api = svc.publicApiUrl();
    return {
      settings: messagingSettings(ctx.agency), topics: TOPIC_KEYS.map((value) => ({ value, label: TOPICS[value].label, always_written: 'never' in TOPICS[value] })), defaults: DEFAULT_SETTINGS, numbers: await textNumbers(ctx.agency.id), canManage: ctx.can('setup.integrations') || ctx.can('setup.agency'),
      discreetMembers: await discreetMembers(ctx.agency.id), connections: await channelsOf(ctx.agency.id), dropped: await droppedConnections(ctx.agency.id),
      webhooks: { smsInbound: `${api}/api/messaging/webhooks/twilio/inbound`, smsStatus: `${api}/api/messaging/webhooks/twilio/status`, emailInbound: `${api}/api/messaging/webhooks/resend/inbound`, emailSigned: Boolean(process.env.RESEND_WEBHOOK_SECRET), emailReports: `${api}/api/messaging/webhooks/zeptomail`, emailReportsSigned: Boolean(env.ZEPTOMAIL_WEBHOOK_KEY) },
      push: { configured: pushConfigured(), publicKey: vapid().publicKey },
      outbox: (await query(`select case when meta ->> 'simulated' = 'true' then 'simulated' else status end as status, count(*)::int as count from outbox_message where agency_id = $1 and created_at > $2 group by 1`, [ctx.agency.id, new Date(now().getTime() - 7 * 86400_000)])),
      optOuts: ctx.can('conversation.view') ? await query(`select o.channel, o.address, o.opted_out_at, o.keyword, o.source, l.method, l.by_name from msg_optout o left join lateral (select c.method, u.name as by_name from msg_consent_log c left join "user" u on u.id = c.created_by where c.agency_id = o.agency_id and c.channel = o.channel and c.address = o.address and c.action = 'stop' order by c.created_at desc limit 1) l on true where o.agency_id = $1 order by opted_out_at desc limit 200`, [ctx.agency.id]) : [],
    };
  });

  app.patch('/api/messaging/settings', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('setup.integrations') && !ctx.can('setup.agency')) throw forbidden();
    const clock = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Enter a time such as 19:00.').nullable();
    const body = z.object({
      displayName: z.string().min(2).max(40).optional(), quietStart: clock.unwrap().optional(), quietEnd: clock.unwrap().optional(), capPerDay: z.number().int().min(0).max(50).nullable().optional(), capPerWeek: z.number().int().min(0).max(200).nullable().optional(),
      capsConfirmed: z.boolean().optional(), givenTopics: z.array(z.enum(TOPIC_KEYS as [Topic, ...Topic[]])).max(8).optional().describe('Topics that may go by text to a number given for care, without a written agreement.'), freeTextSms: z.boolean().optional(), requireVerified: z.boolean().optional(), maxSmsLength: z.number().int().min(70).max(1600).nullable().optional(),
      responseTargetMinutes: z.number().int().min(1).max(43200).nullable().optional(), helpPhone: z.string().max(30).nullable().optional(), discreetName: z.string().max(30).nullable().optional(), secureLink: z.string().url().max(300).nullable().optional(),
      inboundEmail: z.string().email().nullable().optional(), emailNotice: z.string().max(1000).nullable().optional(), languageNotice: z.string().max(1000).nullable().optional(), officeHours: z.record(z.string(), z.object({ from: z.string(), to: z.string() }).nullable()).nullable().optional().describe('Open from and to for each day (sun to sat), as HH:mm.'), defaultLanguage: z.string().max(40).optional(), broadcastTo: z.array(z.enum(['member', 'lead'])).optional().describe('Broadcasts may also go to members and leads.'), textDetails: z.enum(['agreed', 'all']).optional().describe('agreed: a text tells the day, time or place only to members who agreed after the warning. all: to everybody, a decision of the agency’s counsel.'), startRestores: z.boolean().optional().describe('START from a number that opted out turns texts on again without a new agreement. Not confirmed.'),
    }).parse(request.body);
    if (body.officeHours !== undefined) body.officeHours = checkedHours(body.officeHours);
    await saveMessagingSettings(ctx, body as Partial<MessagingSettings>);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed communication settings: ${settingWords(Object.keys(body))}`, ip: ctx.ip });
    return { ok: true };
  });

  app.get('/api/messaging/me', async (request) => {
    const ctx = await requireMember(request);
    const s = await userSetting(ctx.agency.id, ctx.user.id);
    return { signature: s.signature, signatureDoc: s.signature_doc, replySignatureDoc: s.reply_signature_doc, signatures: s.named_signatures, undoSeconds: s.undo_seconds, outOfOffice: s.out_of_office };
  });
  app.patch('/api/messaging/me', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      signature: z.string().max(1000).nullable().optional(), signatureDoc: z.unknown().optional(), replySignatureDoc: z.unknown().optional(), undoSeconds: z.union(UNDO_CHOICES.map((n) => z.literal(n))).optional(),
      signatures: z.array(z.object({ name: z.string().trim().min(1).max(40), doc: z.unknown() })).max(10).optional(),
      outOfOffice: z.object({ from: z.string().nullable(), until: z.string().nullable(), coverUserId: z.string().nullable().optional(), coverQueueId: uuid.nullable().optional(), note: z.string().max(300).nullable().optional(), autoReply: z.string().max(1000).nullable().optional() }).optional(),
    }).parse(request.body);
    if (body.outOfOffice?.from && body.outOfOffice.until && new Date(body.outOfOffice.until) < new Date(body.outOfOffice.from)) throw badRequest('The return date is before the first day away.');
    if (body.outOfOffice?.coverUserId === ctx.user.id) throw badRequest('Choose someone else to cover for you.');
    // The plain words of a formatted signature are made from it, so that both always say the same.
    const doc = cleanDoc(body.signatureDoc); const signature = body.signatureDoc !== undefined ? { signature_doc: doc, signature: doc ? docText(doc).slice(0, 1000) : null } : body.signature !== undefined ? { signature: body.signature, signature_doc: null } : {};
    const named = body.signatures?.flatMap((x) => { const d = cleanDoc(x.doc); return d ? [{ name: x.name, doc: d }] : []; });
    if (named && new Set(named.map((x) => x.name.toLowerCase())).size !== named.length) throw badRequest('Give each signature its own name.');
    await saveUserSetting(ctx.agency.id, ctx.user.id, { ...(named ? { named_signatures: named } : {}), ...signature, ...(body.replySignatureDoc !== undefined ? { reply_signature_doc: cleanDoc(body.replySignatureDoc) } : {}), ...(body.undoSeconds !== undefined ? { undo_seconds: body.undoSeconds } : {}), ...(body.outOfOffice ? { out_of_office: body.outOfOffice } : {}) });
    return { ok: true };
  });

  // ----- Files shared in conversations and chat -----
  /** For the person who got a secure email: no sign-in, the link and the password. */
  const secureHits = new Map<string, number[]>();
  const secureLimit = (ip: string) => {
    const at = Date.now(); const recent = (secureHits.get(ip) ?? []).filter((t) => at - t < 60_000);
    if (recent.length >= 30) throw new HttpError(429, 'too_many_requests', 'Too many requests. Please wait a minute and try again.');
    recent.push(at); secureHits.set(ip, recent);
  };
  const asked = z.object({ password: z.string().max(100).optional(), file_id: z.string().uuid().optional() });
  app.post<{ Params: { token: string } }>('/api/public/secure-email/:token', async (request) => (secureLimit(request.ip), openSecureEmail(request.params.token, asked.parse(request.body ?? {}).password, request.ip, true)));
  app.post<{ Params: { token: string } }>('/api/public/secure-email/:token/file', async (request, reply) => {
    secureLimit(request.ip); const i = asked.parse(request.body ?? {}); return sendUpload(reply, await secureFile(request.params.token, i.password ?? '', i.file_id ?? '', request.ip));
  });

  app.post('/api/messaging/files', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!ctx.can('conversation.edit') && !ctx.can('conversation.view')) throw forbidden();
    const file = await incomingFile(ctx, request, 25 * 1024 * 1024);
    if (!file) throw badRequest('Choose a file.');
    if (refusedFile(file.filename)) throw badRequest('This kind of file cannot be shared.');
    const data = await file.toBuffer();
    if (file.file.truncated || data.length > 25 * 1024 * 1024) throw badRequest('Files can be at most 25 MB.');
    await assertClean(data);
    const fields = file.fields as Record<string, { value?: string } | undefined>;
    const scope = fields.scope?.value === 'chat' ? 'chat_channel' : 'conversation';
    const recordId = isUuid(fields.recordId?.value) ? fields.recordId!.value! : null;
    if (recordId) { if (scope === 'conversation') await svc.threadFor(ctx, recordId, 'edit'); else await chat.channelFor(ctx, recordId); }
    reply.code(201);
    return keepFile(ctx.agency.id, { name: file.filename, mime: file.mimetype, data, object: scope, recordId, uploadedBy: ctx.user.id });
  });

  /** A file of a conversation or channel, for whoever may open where it stands. */
  const openFile = async (ctx: Awaited<ReturnType<typeof requireMember>>, id: string) => {
    if (!isUuid(id)) throw notFound('File');
    const [row] = await query<{ name: string; mime: string; storage_key: string; object: string | null; record_id: string | null; uploaded_by: string | null }>(`select name, mime, storage_key, object, record_id, uploaded_by from attachment where id = $1 and agency_id = $2 and deleted_at is null and category = 'message'`, [id, ctx.agency.id]);
    if (!row || !row.storage_key.startsWith('messaging')) throw notFound('File');
    if (row.object === 'conversation' && row.record_id) await svc.threadFor(ctx, row.record_id);
    // A file attached to a message not sent yet is only for the person who attached it.
    else if (!row.record_id && row.uploaded_by !== ctx.user.id) throw notFound('File');
    else if (row.object === 'chat_channel' && row.record_id) await chat.channelFor(ctx, row.record_id);
    return row;
  };
  app.get<{ Params: { id: string } }>('/api/messaging/files/:id', async (request, reply) => sendUpload(reply, await openFile(await requireMember(request), request.params.id)));
  /** Word, Excel and CSV files as safe HTML, so that they are read without leaving the conversation. */
  app.get<{ Params: { id: string } }>('/api/messaging/files/:id/view', async (request) => {
    const file = await openFile(await requireMember(request), request.params.id);
    return { html: await officeView(file.mime, await fileBytes(file)) };
  });

  /** An email as a file that other mail programs open. */
  app.get<{ Params: { id: string } }>('/api/messaging/messages/:id/file', async (request, reply) => {
    const ctx = await requireMember(request); if (!isUuid(request.params.id)) throw notFound('Message');
    const file = await mailFile(ctx, request.params.id);
    return reply.header('content-type', 'message/rfc822').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`).header('x-content-type-options', 'nosniff').send(file.data);
  });

  // ----- Broadcasts -----
  const broadcastSchema = z.object({
    name: z.string().max(120).optional(), audience: z.enum(AUDIENCES), channel: z.enum(['sms', 'email']), templateId: uuid,
    filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })).max(30).optional(), match: z.enum(['and', 'or']).optional(), q: z.string().max(200).optional(),
    throttlePerMinute: z.number().int().min(1).max(600).optional(), scheduledAt: z.string().nullable().optional(), campaignId: uuid.nullable().optional(),
  });
  app.post('/api/messaging/broadcasts/preview', async (request) => {
    const ctx = await requireMember(request);
    return previewBroadcast(ctx, broadcastSchema.parse(request.body) as never);
  });
  app.post('/api/messaging/broadcasts', async (request, reply) => {
    const ctx = await requireMember(request);
    const result = await startBroadcast(ctx, broadcastSchema.parse(request.body) as never);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'message', object: 'broadcast', recordId: result.id, summary: `Started a broadcast to ${result.total} people`, ip: ctx.ip });
    reply.code(201);
    return result;
  });
  app.get('/api/messaging/broadcasts', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'broadcast.view');
    return { broadcasts: await query(`select b.id, b.name, b.status, b.audience, b.channel, b.template_id, t.name as template_name, b.throttle_per_minute, b.scheduled_at, b.started_at, b.finished_at, b.total_count, b.sent_count, b.simulated_count, b.skipped_count, b.failed_count, b.created_at, u.name as created_by_name
                                       from o_broadcast b left join o_message_template t on t.id = b.template_id left join "user" u on u.id = b.created_by where b.agency_id = $1 and b.deleted_at is null order by b.created_at desc limit 500`, [ctx.agency.id]) };
  });
  app.get<{ Params: { id: string } }>('/api/messaging/broadcasts/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'broadcast.view');
    const { status } = z.object({ status: z.string().optional() }).parse(request.query);
    const [broadcast] = await query(`select b.*, t.name as template_name, c.name as campaign_name, u.name as created_by_name from o_broadcast b left join "user" u on u.id = b.created_by left join o_message_template t on t.id = b.template_id left join o_campaign c on c.id = b.campaign_id and c.deleted_at is null where b.id = $1 and b.agency_id = $2 and b.deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!broadcast) throw notFound('Broadcast');
    const all = await query<{ person_object: string; person_id: string }>(`select id, person_object, person_id, name, address, language, status, reasons, body, send_at, sent_at from msg_broadcast_recipient where broadcast_id = $1 ${status === 'pending' ? `and status in ($2, 'queued')` : status ? 'and status = $2' : ''} order by name nulls last limit 5000`, status ? [request.params.id, status] : [request.params.id]);
    const reasons = await query(`select r as reason, count(*)::int as count from msg_broadcast_recipient, jsonb_array_elements_text(reasons) r where broadcast_id = $1 and status in ('skipped','failed') group by 1 order by 2 desc`, [request.params.id]);
    // Whoever this person may not open is counted, never named.
    const seen = new Set<string>(); for (const object of new Set(all.map((r) => r.person_object))) for (const id of await visibleIds(ctx, object, all.filter((r) => r.person_object === object).map((r) => r.person_id))) seen.add(`${object}:${id}`);
    const recipients = all.filter((r) => seen.has(`${r.person_object}:${r.person_id}`)); return { broadcast, recipients, hidden: all.length - recipients.length, reasons };
  });
  app.post<{ Params: { id: string } }>('/api/messaging/broadcasts/:id/cancel', async (request) => {
    const ctx = await requireMember(request);
    return cancelBroadcast(ctx, request.params.id);
  });

  // ----- Staff chat -----
  app.get('/api/chat/channels', async (request) => {
    const ctx = await requireMember(request);
    const { archived } = z.object({ archived: z.coerce.boolean().optional() }).parse(request.query);
    return { channels: await chat.listChannels(ctx, { archived }), me: ctx.user.id, present: await chat.presentNow(ctx) };
  });
  app.post('/api/chat/channels', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ name: z.string().min(2).max(60), topic: z.string().max(200).nullable().optional(), isPrivate: z.boolean().optional(), teamId: uuid.nullable().optional(), programId: uuid.nullable().optional(), memberIds: z.array(z.string()).max(200).optional() }).parse(request.body);
    reply.code(201);
    return chat.createChannel(ctx, body);
  });
  app.post('/api/chat/direct', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ userIds: z.array(z.string()).min(1).max(8) }).parse(request.body);
    return chat.openDirect(ctx, body.userIds);
  });
  app.patch<{ Params: { id: string } }>('/api/chat/channels/:id', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ name: z.string().max(80).nullable().optional(), topic: z.string().max(200).nullable().optional(), archived: z.boolean().optional(), muted: z.boolean().optional(), join: z.boolean().optional(), leave: z.boolean().optional(), addMembers: z.array(z.string()).max(100).optional(), removeMembers: z.array(z.string()).max(100).optional() }).parse(request.body);
    await chat.updateChannel(ctx, request.params.id, body);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/chat/channels/:id/messages', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ before: z.string().datetime().optional(), around: uuid.optional(), parentId: uuid.optional(), limit: z.coerce.number().int().min(1).max(200).optional() }).parse(request.query);
    return chat.listMessages(ctx, request.params.id, q);
  });
  app.post<{ Params: { id: string } }>('/api/chat/channels/:id/messages', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ body: z.string().max(8000).default(''), parentId: uuid.nullable().optional(), attachments: attachmentList.optional() }).parse(request.body);
    reply.code(201);
    return chat.postMessage(ctx, request.params.id, body);
  });
  app.post<{ Params: { id: string } }>('/api/chat/channels/:id/read', async (request) => {
    const ctx = await requireMember(request);
    await chat.markChannelRead(ctx, request.params.id);
    return { ok: true };
  });
  app.patch<{ Params: { id: string } }>('/api/chat/messages/:id', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ body: z.string().max(8000).optional(), delete: z.boolean().optional(), restore: z.boolean().optional(), react: z.string().max(16).optional() }).parse(request.body);
    await chat.editMessage(ctx, request.params.id, body);
    return { ok: true };
  });
  app.get('/api/chat/search', async (request) => {
    const ctx = await requireMember(request);
    const { q } = z.object({ q: z.string().max(200).default('') }).parse(request.query);
    return chat.searchChat(ctx, q);
  });

  // ----- Notification centre -----
  app.get('/api/messaging/notifications', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ filter: z.enum(NOTICE_FILTERS).default('all'), kind: z.string().max(40).optional(), from: z.string().max(64).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(request.query);
    const { items, total, unread } = await noticeList(ctx, q.filter === 'priority' ? { ...q, page: 1, size: 200 } : { ...q, size: 50 });
    // Whom the person can filter by: whoever caused any notice of theirs.
    const people = await query<{ id: string; name: string }>(`select id, name from "user" where id in (select actor_id from notification where agency_id = $1 and user_id = $2 and actor_id is not null) order by name`, [ctx.agency.id, ctx.user.id]);
    // Judged at the moment of opening: what the person may no longer open is left out, and the order by importance counts only what is left.
    const readable = await stillOpen(ctx, items); const shownItems = q.filter === 'priority' ? await inOrder(ctx.agency.id, readable) : readable;
    // A notice about a task the person may still open offers following and a reply in place.
    const taskOf = (link: string | null) => /^\/tasks\?task=([0-9a-f-]{36})$/.exec(link ?? '')?.[1] ?? null;
    const ids = [...new Set(shownItems.map((i) => taskOf(i.link)).filter((id): id is string => Boolean(id)))];
    const open = ids.length && ctx.can('task.view') ? await visibleIds(ctx, 'task', ids) : new Set<string>();
    const tasks = open.size ? await query<{ id: string; status: string; watcher_ids: string[] | null }>(`select id, status, watcher_ids from o_task where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...open]]) : [];
    const following = new Map(tasks.map((t) => [t.id, (t.watcher_ids ?? []).includes(ctx.user.id)]));
    // An alarm that the care team closed no longer asks anybody to act. One whose task this person can't see counts as open.
    const done = new Set(tasks.filter((t) => !(OPEN_TASK as readonly string[]).includes(t.status)).map((t) => t.id));
    return { items: shownItems.map((i) => { const task = taskOf(i.link); return { ...(i.kind === 'crisis' ? { over: Boolean(task && done.has(task)) } : {}), ...i, rule: ruleOf(i.event), task_id: task && following.has(task) ? task : null, following: task ? following.get(task) ?? false : false }; }), people, total: q.filter === 'priority' ? shownItems.length : total, unread };
  });
  // Who is out of office or not to be disturbed right now, for the mark on their picture. Never why.
  app.get('/api/messaging/presence', async (request) => {
    const ctx = await requireMember(request);
    const people = await query<{ user_id: string; notify: { pausedUntil?: string | null; quietStart?: string | null; quietEnd?: string | null } | null }>(
      `select m.user_id, s.notify from membership m left join msg_user_setting s on s.agency_id = m.agency_id and s.user_id = m.user_id where m.agency_id = $1 and m.status = 'active'`, [ctx.agency.id]);
    const at = now();
    const out = await outNow(ctx.agency.id, ctx.agency.timezone, people.map((p) => p.user_id));
    const quiet = people.filter((p) => Boolean(p.notify?.pausedUntil && new Date(p.notify.pausedUntil) > at) || quietHours(at, ctx.agency.timezone, p.notify?.quietStart, p.notify?.quietEnd).quiet).map((p) => p.user_id);
    return { out, quiet };
  });
  app.post('/api/messaging/notifications/update', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ ids: z.array(uuid).max(500).optional(), all: z.boolean().optional(), read: z.boolean().optional(), archived: z.boolean().optional(), bookmarked: z.boolean().optional(), snoozedUntil: z.string().nullable().optional(), notUseful: z.boolean().optional() }).parse(request.body);
    if (!body.all && !body.ids?.length) throw badRequest('Choose at least one notification.');
    const at = now();
    const sets: string[] = []; const params: unknown[] = [ctx.agency.id, ctx.user.id];
    const push = (sql: string, value: unknown) => { params.push(value); sets.push(sql.replace('?', `$${params.length}`)); };
    if (body.read !== undefined) push('read_at = ?', body.read ? at : null);
    if (body.archived !== undefined) push('archived_at = ?', body.archived ? at : null);
    if (body.bookmarked !== undefined) push('bookmarked_at = ?', body.bookmarked ? at : null);
    // Reported as not useful: it leaves the list. The task or deadline behind it is not touched.
    if (body.notUseful) { push('not_useful_at = ?', at); push('archived_at = ?', at); }
    if (body.snoozedUntil !== undefined) {
      const until = body.snoozedUntil ? new Date(body.snoozedUntil) : null;
      if (until && (Number.isNaN(until.getTime()) || until <= at)) throw badRequest('Choose a time in the future.');
      push('snoozed_until = ?', until);
    }
    if (!sets.length) return { changed: 0 };
    let where = 'agency_id = $1 and user_id = $2';
    if (!body.all) { params.push(body.ids); where += ` and id = any($${params.length}::uuid[])`; }
    const rows = await query(`update notification set ${sets.join(', ')} where ${where} returning id`, params);
    return { changed: rows.length };
  });
  app.get('/api/messaging/notification-preferences', async (request) => {
    const ctx = await requireMember(request);
    const s = await userSetting(ctx.agency.id, ctx.user.id);
    return {
      events: notificationEvents().filter((e) => !e.always).map((e) => ({ key: e.key, label: e.label, group: e.group, ...prefFor(s.notify.events, e.key) })),
      digestHour: s.notify.digestHour, quietStart: s.notify.quietStart, quietEnd: s.notify.quietEnd, pausedUntil: s.notify.pausedUntil,
      push: { configured: pushConfigured(), publicKey: vapid().publicKey, subscriptions: s.push_subscriptions.length }, email: await channelOf(ctx.agency.id, 'email'), text: { connected: (await channelOf(ctx.agency.id, 'sms')).connected, phone: s.notify.phone?.confirmed_at ? s.notify.phone.number : null, waiting: Boolean(s.notify.phone && !s.notify.phone.confirmed_at) },
    };
  });
  app.patch('/api/messaging/notification-preferences', async (request) => {
    const ctx = await requireMember(request);
    const clock = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).nullable();
    const body = z.object({
      events: z.record(z.string(), z.object({ in_app: z.boolean().optional(), email: z.enum(['off', 'instant', 'hourly', 'daily', 'weekly']).optional(), text: z.enum(['off', 'instant', 'hourly', 'daily']).optional(), push: z.boolean().optional() })).optional(),
      digestHour: z.number().int().min(0).max(23).optional(), quietStart: clock.optional(), quietEnd: clock.optional(), pausedUntil: z.string().nullable().optional(),
    }).parse(request.body);
    const s = await userSetting(ctx.agency.id, ctx.user.id);
    const events = { ...s.notify.events };
    for (const [key, value] of Object.entries(body.events ?? {})) events[key] = { ...(events[key] ?? {}), ...value };
    await saveUserSetting(ctx.agency.id, ctx.user.id, { notify: { ...s.notify, events, digestHour: body.digestHour ?? s.notify.digestHour, quietStart: body.quietStart === undefined ? s.notify.quietStart : body.quietStart, quietEnd: body.quietEnd === undefined ? s.notify.quietEnd : body.quietEnd, pausedUntil: body.pausedUntil === undefined ? s.notify.pausedUntil : body.pausedUntil } });
    return { ok: true };
  });
  app.post('/api/messaging/push/subscribe', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ endpoint: z.string().url().max(1000), keys: z.record(z.string(), z.string()).optional() }).parse(request.body);
    if (!pushConfigured()) throw badRequest('Browser notifications are not set up for this site yet.');
    const s = await userSetting(ctx.agency.id, ctx.user.id);
    const list = [...s.push_subscriptions.filter((x) => x.endpoint !== body.endpoint), { endpoint: body.endpoint, keys: body.keys, added_at: now().toISOString() }].slice(-10);
    await saveUserSetting(ctx.agency.id, ctx.user.id, { push_subscriptions: list });
    return { ok: true };
  });
  app.post('/api/messaging/push/unsubscribe', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ endpoint: z.string().max(1000).optional() }).parse(request.body ?? {});
    const s = await userSetting(ctx.agency.id, ctx.user.id);
    await saveUserSetting(ctx.agency.id, ctx.user.id, { push_subscriptions: body.endpoint ? s.push_subscriptions.filter((x) => x.endpoint !== body.endpoint) : [] });
    return { ok: true };
  });

  // ----- For developers: pretend a person replied (never available in production) -----
  app.post('/api/messaging/dev/inbound', async (request) => {
    if (env.NODE_ENV === 'production') throw notFound('Page');
    const ctx = await requireMember(request);
    assertCan(ctx, 'conversation.edit');
    const body = z.object({ channel: z.enum(['sms', 'email', 'secure']), from: z.string().max(200).optional(), threadId: uuid.optional(), body: z.string().min(1).max(5000), subject: z.string().max(200).optional(), cc: z.array(z.string().max(200)).max(20).optional(), html: z.string().max(100_000).optional() }).parse(request.body);
    let from = body.from ?? ''; let participantId: string | null = null;
    if (body.threadId) {
      await svc.threadFor(ctx, body.threadId);
      const person = (await svc.participantsOf(body.threadId)).find((p) => p.kind !== 'staff');
      if (!person) throw badRequest('No one outside the agency is in this conversation.');
      participantId = person.id;
      from = from || (body.channel === 'sms' ? person.phone : person.email) || '';
    }
    if (body.channel !== 'secure' && !from) throw badRequest('Enter the phone number or email the reply comes from.');
    const result = await svc.receiveInbound(ctx.agency.id, {
      channel: body.channel, from, body: body.body, subject: body.subject, participantId, simulated: true, ...(body.channel === 'email' ? { threadId: body.threadId ?? null, cc: (body.cc ?? []).flatMap((c) => { const r = readAddress(c); return r ? [r] : []; }), ...(body.html ? (({ doc, quoted, images }) => ({ doc, quoted, images }))(readEmailHtml(body.html)) : {}) } : {}),
    });
    await deliverDue(10).catch(() => 0);
    return result;
  });
  app.post('/api/messaging/dev/deliver', async (request) => {
    if (env.NODE_ENV === 'production') throw notFound('Page');
    await requireMember(request);
    return { processed: await deliverDue(50) };
  });

  // ----- Unsubscribe from email (public; opened from the link at the bottom of an email) -----
  const page = (title: string, text: string, form = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="robots" content="noindex"><style>body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2433;background:#fff}main{max-width:26rem;margin:0 auto;padding:3rem 1.25rem}h1{font-size:1.5rem;margin:0 0 .5rem}p{margin:0 0 1.5rem;overflow-wrap:anywhere}button{font:inherit;font-weight:600;width:100%;min-height:44px;padding:.6rem 1rem;border:0;border-radius:8px;background:#2a5bd7;color:#fff;cursor:pointer}@media (prefers-color-scheme:dark){body{background:#141821;color:#e8eaf0}}</style></head><body><main><h1>${title}</h1><p>${text}</p>${form}</main></body></html>`;
  const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  app.get<{ Params: { token: string } }>('/api/messaging/unsubscribe/:token', async (request, reply) => {
    const parsed = svc.readUnsubscribeToken(request.params.token);
    reply.header('content-type', 'text/html; charset=utf-8');
    if (!parsed) return reply.code(404).send(page('Link not found', 'This unsubscribe link is not valid. Reply to the email with the word “unsubscribe” instead.'));
    return page('Stop email?', `Select the button to stop emails to ${escapeHtml(parsed.address)}.`, `<form method="post"><button type="submit">Stop email to this address</button></form>`);
  });
  // A mail client's one-click button and the button on this page both send a plain form, whose fields do not matter.
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_request, body, done) => done(null, body));
    scope.post<{ Params: { token: string } }>('/api/messaging/unsubscribe/:token', async (request, reply) => {
      const parsed = svc.readUnsubscribeToken(request.params.token);
      reply.header('content-type', 'text/html; charset=utf-8');
      if (!parsed) return reply.code(404).send(page('Link not found', 'This unsubscribe link is not valid.'));
      // The signed link names the agency; nobody is signed in.
      await inAgency(parsed.agencyId, () => setEmailOptOut(parsed.agencyId, parsed.address, true, 'link', null));
      return page('You are unsubscribed', `We will not send more email to ${escapeHtml(parsed.address)}.`);
    });
  });

  await app.register(webhookRoutes);
}

async function setEmailOptOut(agencyId: string, address: string, optedOut: boolean, source: string, by: string | null, method?: svc.OptOutMethod | null): Promise<void> {
  const at = now();
  const people = await peopleOnAddress(agencyId, 'email', address);
  if (optedOut) await query(`insert into msg_optout (agency_id, channel, address, opted_out_at, keyword, source) values ($1,'email',$2,$3,'unsubscribe',$4) on conflict do nothing`, [agencyId, address, at, source]);
  else await query(`delete from msg_optout where agency_id = $1 and channel = 'email' and address = $2`, [agencyId, address]);
  await query(`update o_contact set email_opt_out = $3, updated_at = $4 where agency_id = $1 and lower(email) = $2 and deleted_at is null`, [agencyId, address, optedOut, at]);
  await query(`insert into msg_consent_log (agency_id, channel, address, action, keyword, people, applied_at, source, created_by, created_at, method) values ($1,'email',$2,$3,'unsubscribe',$4,$5,$6,$7,$5,$8)`,
    [agencyId, address, optedOut ? 'stop' : 'start', JSON.stringify(people.map((p) => ({ object: p.object, id: p.id, name: p.name }))), at, source, by, method ?? null]);
}

/** Carriers post here. Bodies are kept as text so their signatures can be checked. */
async function webhookRoutes(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(['application/x-www-form-urlencoded', 'application/json'], { parseAs: 'string' }, (_request, body, done) => done(null, body));

  const twilioParams = (request: { body: unknown; headers: Record<string, unknown>; url: string }) => {
    const params = Object.fromEntries(new URLSearchParams(String(request.body ?? '')));
    const url = `${svc.publicApiUrl()}${request.url}`;
    const ok = validTwilioSignature(process.env.TWILIO_AUTH_TOKEN, String(request.headers['x-twilio-signature'] ?? ''), url, params);
    return { params, ok };
  };

  app.post('/api/messaging/webhooks/twilio/inbound', async (request, reply) => {
    const { params, ok } = twilioParams(request);
    if (!ok) { await noteBadSignature('an incoming text', request.ip, params.To); return reply.code(403).send({ code: 'bad_signature', message: 'Signature check failed.' }); }
    const call = [String(request.headers['x-twilio-signature']), request.url]; if (await takenBefore(...call)) return reply.code(409).send(REPEATED);
    // A text that could not be filed is an error to the provider, which then reports it and may send it again. It is never answered as if it had arrived.
    const result = await receiveText(params); await markTaken(...call);
    // The answer to "1" or "2" on an appointment reminder goes back in the same exchange.
    const answer = result?.handled === 'message' ? result.reply : null;
    const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return reply.header('content-type', 'text/xml').send(`<?xml version="1.0" encoding="UTF-8"?><Response>${answer ? `<Message>${xml(answer)}</Message>` : ''}</Response>`);
  });

  app.post('/api/messaging/webhooks/twilio/status', async (request, reply) => {
    const { params, ok } = twilioParams(request);
    if (!ok) { await noteBadSignature('a delivery report', request.ip); return reply.code(403).send({ code: 'bad_signature', message: 'Signature check failed.' }); }
    const call = [String(request.headers['x-twilio-signature']), request.url]; if (await takenBefore(...call)) return reply.code(409).send(REPEATED);
    const status = params.MessageStatus;
    if (params.MessageSid && status) {
      const { twilioErrorText } = await import('../modules/messaging/adapters.js');
      if (status === 'delivered') await recordDeliveryStatus(params.MessageSid, 'delivered', null);
      else if (status === 'failed' || status === 'undelivered') await recordDeliveryStatus(params.MessageSid, 'failed', twilioErrorText(params.ErrorCode));
    }
    await markTaken(...call);
    return reply.code(204).send();
  });

  app.post('/api/messaging/webhooks/zeptomail', async (request, reply) => {
    const raw = String(request.body ?? '');
    if (!raw) return reply.code(200).send(); // the "verify" button of the provider's page posts nothing
    if (!validZeptoSignature(env.ZEPTOMAIL_WEBHOOK_KEY, String(request.headers['producer-signature'] ?? ''), raw, now().getTime())) { await noteBadSignature('an email delivery report', request.ip); return reply.code(403).send({ code: 'bad_signature', message: 'Signature check failed.' }); }
    const call = ['zeptomail', String(request.headers['producer-signature'])]; if (await takenBefore(...call)) return reply.code(409).send(REPEATED);
    let event: unknown; try { event = JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw.replace(/^[^=]*=/, '').replace(/\+/g, ' '))); } catch { return reply.code(400).send({ code: 'invalid_json', message: 'Not JSON.' }); }
    for (const n of zeptoNotices(event)) {
      const whose = await recordMailNotice(n.ids, n.what === 'delivered' ? 'delivered' : 'failed', n.what === 'bounced' ? 'The email bounced: the address does not accept mail.' : n.what === 'complaint' ? 'The person marked the email as unwanted.' : null);
      // Whoever calls our email unwanted gets no more of it.
      if (whose && n.what === 'complaint') await inAgency(whose.agencyId, () => setEmailOptOut(whose.agencyId, whose.address.toLowerCase(), true, 'reply', null)); // One report can hold emails of several agencies.
    }
    await markTaken(...call);
    return reply.code(204).send();
  });

  app.post('/api/messaging/webhooks/resend/inbound', async (request, reply) => {
    const raw = String(request.body ?? '');
    const secret = process.env.RESEND_WEBHOOK_SECRET;
    const ok = validSvixSignature(secret, { id: String(request.headers['svix-id'] ?? ''), timestamp: String(request.headers['svix-timestamp'] ?? ''), signature: String(request.headers['svix-signature'] ?? '') }, raw, now().getTime());
    if (!ok) { await noteBadSignature('an incoming email', request.ip); return reply.code(403).send({ code: 'bad_signature', message: 'Signature check failed.' }); }
    let event: { type?: string; data?: { email_id?: string; from?: string; to?: string[]; cc?: string[]; bcc?: string[]; subject?: string; message_id?: string } };
    try { event = JSON.parse(raw); } catch { return reply.code(400).send({ code: 'invalid_json', message: 'Not JSON.' }); }
    const data = event.data ?? {};
    if (event.type === 'email.received' && data.email_id && data.from) {
      const intake = await agencyForIntake([...(data.to ?? []), ...(data.cc ?? []), ...(data.bcc ?? [])]);
      if (intake) {
        enterAgency(intake);
        const [content, attached] = await Promise.all([fetchReceivedEmail(data.email_id), fetchReceivedFiles(data.email_id)]);
        await takeIntakeMail(intake, { from: data.from, subject: data.subject ?? null, text: content?.text || '(The email had no text.)', providerId: data.message_id ?? data.email_id, files: attached.files, lost: attached.lost });
        return reply.code(204).send();
      }
      await receiveEmail({ emailId: data.email_id, from: data.from, to: data.to ?? [], subject: data.subject ?? null, messageId: data.message_id ?? null }, { unsubscribe: (agencyId, address) => setEmailOptOut(agencyId, address, true, 'reply', null) })
        .catch((error) => request.log.warn({ err: String(error) }, 'inbound email not filed'));
    }
    return reply.code(204).send();
  });
}
