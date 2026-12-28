// The background loop: delivers what is waiting in the outbox (with retries that back off), re-runs
// the sending rules at the moment each message leaves, wakes snoozed conversations, warns about
// replies that are nearly due, advances broadcasts and sends notification summaries.
// Turned off with DISABLE_JOBS (tests and one-off scripts).
import { env } from '../../env.js';
import { startCrisisJobs } from '../crisis/crisis.js';
import { crisisThreadsSql } from '../crisis/rule.js';
import { heardFrom, watchConnections } from './connections.js';
import { callInstead, urgentCall } from './call-instead.js';
import { logFailure } from '../../lib/errors.js';
import { isSendUse } from './uses.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { switchedOff } from '../platform-console/switches.js';
import { isSalesWorkspace, reachesOutside, vendorProblem } from '../platform-console/outside.js';
import { startDueWording } from './template-tools.js';
import { askApprovals } from './template-versions.js';
import { numberFor } from './numbers.js';
import { ownSender } from './own-domain.js';
import { neutralLinks } from '../portal/links.js';
import type { AgencyRow } from '../../lib/context.js';
import { vendorMissing } from '../platform-console/tenant-info.js';
import { adapterFor, simulators, type OutboundMessage } from './adapters.js';
import { askedFor, discreetBecause, discreetWords, noName } from './discreet.js';
import { readsMessages } from '../portal/reads-messages.js';
import { copyProblems, senderOf, type Copy } from './email.js';
import { fileBytes, filesById } from './files.js';
import { pictureIds, type RichDoc } from './rich-text.js';
import { recount, tickBroadcasts } from './broadcast.js';
import { platformInfo } from '../platform-console/tenant-info.js';
import { emailHtml, withHeader, withNotice } from './email-html.js';
import type { Mail } from './mail.js';
import { unansweredRules, urgentFollowUps } from './rules-run.js';
import { notify, notifyMany, sendDigests } from './notify.js';
import { loadPerson } from './people.js';
import { langOf, MAX_ATTEMPTS, type NoticeEvent, type Purpose, retryDelayMs, slaState } from './rules.js';
import { addEvent, decide, logBlocked, publicApiUrl, unsubscribeToken } from './service.js';
import { loadAgency, messagingSettings } from './settings.js';
import { supervisorFor } from '../workforce/supervisor.js';
import { askSafeContactFor, unsafeAddress } from '../programs/safe-contact.js';
import { every, type Job } from '../../lib/jobs.js';

interface OutboxRow {
  id: string; agency_id: string; channel: string; to: string | null; to_address: string | null; subject: string | null; body: string; status: string; kind: string | null; attempts: number;
  meta: Record<string, unknown>; attachments: Array<{ filename: string; content_type?: string; content: string }> | null; member_id: string | null; user_id: string | null; created_by: string | null; related_id?: string | null; scheduled_at?: Date | null; cc?: Copy[] | null; bcc?: Copy[] | null; html?: string | null;
}

async function finish(row: OutboxRow, status: 'sent' | 'delivered' | 'failed' | 'blocked', fields: { error?: string | null; providerId?: string | null; simulated?: boolean; body?: string; subject?: string | null }): Promise<void> {
  const at = now();
  const good = status === 'sent' || status === 'delivered';
  await query(
    `update outbox_message set status = $2, error = $3, provider_id = coalesce($4, provider_id), sent_at = case when $5 then $6 else sent_at end, delivered_at = case when $2 = 'delivered' then $6 else delivered_at end,
            meta = meta || $7::jsonb, body = coalesce($8, body), subject = coalesce($9, subject), next_attempt_at = null where id = $1`,
    [row.id, status, fields.error ?? null, fields.providerId ?? null, good, at, JSON.stringify(fields.simulated ? { simulated: true } : {}), fields.body ?? null, fields.subject ?? null]);
  // A password reset link is a key to the account: once the email has gone (or failed for good), do not keep it.
  // The same for a sign-in code, whether it went or not.
  if ((row.kind === 'password_reset' && good) || row.kind === 'booking_code' || row.meta.secret === true) {
    await query(`update outbox_message set meta = meta - 'mail', body = $2, subject = regexp_replace(subject, '[0-9]{4,}', '••••', 'g') where id = $1`, [row.id, row.kind === 'booking_code' ? 'Booking code (removed from the record).' : row.meta.secret === true && row.kind === 'conversation' ? 'Secure email link (removed from the record).' : row.meta.secret === true ? 'Sign-in code (removed from the record).' : 'Password reset link (removed from the record after sending).']);
  }
  const messageId = typeof row.meta.message_id === 'string' ? row.meta.message_id : null;
  if (messageId) {
    await query(
      `update msg_message set status = $2, sent_at = case when $3 then $4 else sent_at end, delivered_at = case when $2 = 'delivered' then $4 else delivered_at end,
              reasons = case when $5::text is null then reasons else jsonb_build_array($5::text) end, meta = meta || $6::jsonb, outside_body = coalesce($7, outside_body) where id = $1`,
      [messageId, status, good, at, good ? null : fields.error ?? null, JSON.stringify(fields.simulated ? { simulated: true } : {}), row.meta.secret === true ? null : fields.body ?? null]);
    if (!good) {
      const author = row.created_by ?? row.user_id;
      const [owner] = await query<{ id: string | null }>(`select t.assignee_id as id from o_conversation t join msg_message m on m.thread_id = t.id where m.id = $1`, [messageId]);
      await notifyMany(row.agency_id, [author, owner?.id], { event: 'message.failed', kind: 'message', title: `${row.channel === 'sms' ? 'Text' : row.channel === 'email' ? 'Email' : 'Message'} ${status === 'blocked' ? 'not sent' : 'not delivered'}`, body: `${fields.error ?? ''} Open the conversation to send it again or create a call task.`.trim(), link: `/inbox?c=${String(row.meta.thread_id ?? '')}` });
    }
  }
  const recipientId = typeof row.meta.recipient_id === 'string' ? row.meta.recipient_id : null;
  if (recipientId) {
    await query(`update msg_broadcast_recipient set status = $2, sent_at = case when $3 then $4 else sent_at end, reasons = case when $5::text is null then reasons else jsonb_build_array($5::text) end where id = $1`,
      [recipientId, status === 'delivered' ? 'delivered' : good ? 'sent' : status === 'blocked' ? 'skipped' : 'failed', good, at, good ? null : fields.error ?? null]);
    if (typeof row.meta.broadcast_id === 'string') await recount(row.meta.broadcast_id);
  }
}

export interface Delivered { agencyId: string; channel: 'sms' | 'email'; address: string; memberId: string | null; userId: string | null; kind: string | null; messageId: string | null; broadcast: boolean; simulated: boolean; outboxId: string }
const deliveredListeners: Array<(event: Delivered) => Promise<void>> = [];
/** The agency's own address for this email. A discreet one, one about SupportSync itself and a setup email keep the SupportSync address. */
export const fromAddressOf = async (agency: AgencyRow | null | undefined, email: { discreet: boolean; kind: string | null; product: boolean }): Promise<string | null> => (!agency || email.discreet || email.product || email.kind === 'onboarding' ? null : ownSender(agency));
/** Other parts of the product hear about each message that really went out (for example to count it as a contact attempt). */
export const onDelivered = (listener: (event: Delivered) => Promise<void>) => { deliveredListeners.push(listener); };
/** For tests: the registered listeners. */
export const __test_delivered = deliveredListeners;

/** Emails about SupportSync itself, to the people who work with it. They carry its look, whichever agency they work for. */
const OURS = new Set(['notification', 'digest', 'staff_reminder', 'daily_agenda', 'staff_security', 'staff_invitation', 'report_delivery', 'operator_alert', 'onboarding']);
const isTestAddress = (address: string) => (env.MAIL_TEST_RECIPIENTS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).includes(address.toLowerCase());
/** Whether an email from this agency to this address would stay in the simulator, so that its link has to be handed over on screen. */
export const emailStaysIn = async (agencyId: string, address: string) => !(await reachesOutside(agencyId, 'email')) && !(isTestAddress(address) && Boolean(adapterFor('email')?.live));

async function deliverOne(row: OutboxRow, fetchImpl?: typeof fetch): Promise<void> {
  const channel = row.channel === 'sms' || row.channel === 'email' ? row.channel : null;
  const address = row.to_address ?? row.to;
  if (!channel || !address) return finish(row, 'failed', { error: 'There’s no phone number or email address to send it to.' });
  // Nothing goes to, or about, a member who is recorded as deceased, whichever part of the product queued it.
  if (row.member_id && (await query(`select 1 from o_member where agency_id = $1 and id = $2 and date_of_death is not null`, [row.agency_id, row.member_id])).length) return finish(row, 'blocked', { error: 'The member is recorded as deceased. No message is sent.' });
  // The same for contact details whose safety check ran out while the message waited, for example for the end of quiet hours. The answer to STOP or HELP still goes.
  // A code or password email that the person asked for this minute also goes. Mail to staff names no member.
  if ((row.member_id || row.meta.staff !== true) && !['optout_confirmation', 'help_reply', 'password_reset', 'booking_code'].includes(row.kind ?? '')) { const unsafe = await unsafeAddress(row.agency_id, row.member_id, address); if (unsafe) { await askSafeContactFor(row.agency_id, unsafe.member_id).catch(logFailure('Safety check task')); return finish(row, 'blocked', { error: unsafe.problem }); } }
  // An off switch holds what is waiting; it goes out when the switch is turned back. Emails that let people sign in, and the answer to STOP or HELP, always go.
  const urgent = row.meta.staff === true || ['optout_confirmation', 'help_reply', 'password_reset', 'invitation', 'staff_invitation', 'portal_invite', 'safety'].includes(row.kind ?? '');
  const off = urgent ? null : await switchedOff(channel === 'sms' ? 'texting' : 'email', row.agency_id) ?? await switchedOff('read_only', row.agency_id);
  if (off) { await query(`update outbox_message set next_attempt_at = $2, error = $3, attempts = greatest(attempts - 1, 0) where id = $1`, [row.id, new Date(now().getTime() + 5 * 60_000), off.message]); return; }
  const system = row.kind === 'optout_confirmation' || row.kind === 'help_reply' || row.meta.staff === true;
  let body = row.body; let subject = row.subject; let html = row.html ?? null; let copies = { cc: row.cc ?? [], bcc: row.bcc ?? [] }; let discreet = false;

  if (!system) {
    // An opt-out covers every message to the number or address, whichever part of the product queued it.
    const out = await query(`select 1 from msg_optout where agency_id = $1 and channel = $2 and address = $3`, [row.agency_id, channel, address.toLowerCase()]);
    if (out.length) {
      const error = channel === 'sms' ? 'This phone number opted out of texts.' : 'This email address unsubscribed.';
      await logBlocked({ agencyId: row.agency_id, channel, address, person: null, threadId: (row.meta.thread_id as string) ?? null, messageId: (row.meta.message_id as string) ?? null, broadcastId: (row.meta.broadcast_id as string) ?? null, purpose: String(row.meta.purpose ?? row.kind ?? ''), outcome: 'blocked', reasons: [error], checks: [], userId: row.created_by });
      return finish(row, 'blocked', { error });
    }
  }
  // Messages from conversations and broadcasts are checked again now, with today's facts.
  if (row.meta.recheck === true && typeof row.meta.person_object === 'string' && typeof row.meta.person_id === 'string') {
    const agency = await loadAgency(row.agency_id);
    const person = agency ? await loadPerson(row.agency_id, row.meta.person_object, row.meta.person_id) : null;
    if (!agency || !person) return finish(row, 'blocked', { error: 'The record of the person it was for was deleted.' });
    const secret = row.meta.secret === true; const built = await decide(agency, {
      person, channel, purpose: (row.meta.purpose as Purpose) ?? 'operational', body: secret ? row.body : String(row.meta.staff_body ?? row.body), subject: (row.meta.staff_subject as string | null) ?? row.subject,
      fromApprovedTemplate: row.meta.from_template === true, typed: row.meta.typed === true, urgentReason: typeof row.meta.urgent_reason === 'string' ? row.meta.urgent_reason : undefined, recipients: Number(row.meta.recipients ?? 1),
      excludeOutboxId: row.id, bulk: typeof row.meta.broadcast_id === 'string', answer: row.meta.answer === true ? true : undefined, signature: (row.meta.signature as string | null) ?? null, doc: (row.meta.doc as RichDoc | undefined) ?? null, signatureDoc: (row.meta.signature_doc as RichDoc | undefined) ?? null, copies: copies.cc.length + copies.bcc.length > 0, ...(isSendUse(row.meta.use) ? { use: row.meta.use, episodeId: (row.meta.episode_id as string | null) ?? null, ...(typeof row.meta.notice === 'string' ? { notice: row.meta.notice as NoticeEvent } : {}) } : typeof row.meta.broadcast_id === 'string' ? { topic: 'notices' as const, notice: true as const } : {}),
    });
    await built.keepSeen?.();
    const reasons = [...built.decision.reasons, ...(built.connectionReason ? [built.connectionReason] : [])];
    if (built.decision.outcome === 'block' || built.connectionReason) {
      await logBlocked({ agencyId: row.agency_id, channel, address: built.address, person, threadId: (row.meta.thread_id as string) ?? null, messageId: (row.meta.message_id as string) ?? null, broadcastId: (row.meta.broadcast_id as string) ?? null, purpose: String(row.meta.purpose ?? ''), outcome: 'blocked', reasons, checks: built.decision.checks, userId: row.created_by });
      if (typeof row.meta.urgent_reason === 'string') await urgentCall(row.agency_id, person, row.created_by, reasons, row.id).catch(logFailure('Task to call the member'));
      if (!built.connectionReason) await callInstead(row.agency_id, person, row.meta.use, built.decision.checks, reasons, row.related_id ? { object: 'calendar_event', id: row.related_id } : null, channel).catch(logFailure('Task to call the member'));
      return finish(row, 'blocked', { error: reasons[0] ?? '' });
    }
    if (built.decision.outcome === 'hold' && built.decision.sendAt) {
      // A message planned for a time that has turned into quiet hours does not go later by itself, unless its template says so or it reminds of an appointment (COMM-170).
      // One that was to leave at once waits: its writer was there a moment ago. A broadcast shows before it starts who waits.
      if (row.scheduled_at && row.meta.next_allowed !== true && row.meta.use !== 'appointment' && typeof row.meta.broadcast_id !== 'string') {
        const why = `${reasons[0]?.replace(/ The message will wait until .*$/, '') ?? 'It is quiet hours for this person.'} The message was planned for this time and is not sent later by itself.`;
        await logBlocked({ agencyId: row.agency_id, channel, address: built.address, person, threadId: (row.meta.thread_id as string) ?? null, messageId: (row.meta.message_id as string) ?? null, purpose: String(row.meta.purpose ?? ''), outcome: 'blocked', reasons: [why], checks: built.decision.checks, userId: row.created_by });
        await callInstead(row.agency_id, person, row.meta.use, built.decision.checks, [why], row.related_id ? { object: 'calendar_event', id: row.related_id } : null).catch(logFailure('Task to call the member'));
        if (typeof row.meta.message_id !== 'string') await notify(row.agency_id, row.user_id, { event: 'message.failed', kind: 'message', title: 'A message was stopped', body: why, link: row.member_id ? `/members/${row.member_id}` : null });
        return finish(row, 'blocked', { error: why });
      }
      await query(`update outbox_message set scheduled_at = $2, next_attempt_at = $2, attempts = greatest(attempts - 1, 0) where id = $1`, [row.id, built.decision.sendAt]);
      if (typeof row.meta.message_id === 'string') await query(`update msg_message set status = 'scheduled', scheduled_at = $2, meta = meta || '{"held_for_quiet_hours": true}'::jsonb where id = $1`, [row.meta.message_id, built.decision.sendAt]);
      return;
    }
    if (built.address && built.address !== address) return finish(row, 'blocked', { error: `The person’s ${channel === 'sms' ? 'phone number' : 'email address'} changed after this message was written. Send it again.` });
    // A code is not in the staff copy, so the words that were queued are the words that go, unless the member asked for notices that say nothing.
    if (built.outside && (!secret || built.discreet)) { body = built.outside.body; subject = built.outside.subject; html = built.outside.html ?? null; } discreet = built.discreet;
    // A copy whose permission ended while the message waited is left out; the others still get it, and the conversation says so.
    const all = [...copies.cc, ...copies.bcc];
    if (all.length) {
      const [thread] = await query<{ member_id: string | null }>(`select member_id from o_conversation where id = $1`, [row.meta.thread_id]);
      const problems = await copyProblems(agency, all, { purpose: (row.meta.purpose as Purpose) ?? 'operational', body, subject, about: person.memberId ?? thread?.member_id ?? null, toAddress: address });
      for (const copy of all) { const unsafe = problems.has(copy.address) || copy.userId ? null : await unsafeAddress(row.agency_id, row.member_id, copy.address); if (unsafe) problems.set(copy.address, `${copy.name}: ${unsafe}`); }
      if (problems.size) {
        const stays = (c: Copy) => !problems.has(c.address); copies = { cc: copies.cc.filter(stays), bcc: copies.bcc.filter(stays) };
        await query(`update msg_message set cc = $2, bcc = $3 where id = $1`, [row.meta.message_id, JSON.stringify(copies.cc), JSON.stringify(copies.bcc)]);
        if (typeof row.meta.thread_id === 'string') await addEvent(row.agency_id, row.meta.thread_id, `A Cc recipient was left off when the email was sent. ${[...problems.values()].join(' ')}`, null);
      }
    }
  }
  // Everything else (an online booking, a code, the answer to STOP) is not written for a person on file. The number or address may still be a member's, who asked not to be texted or to get notices that say nothing.
  else if (row.meta.staff !== true) {
    const asked = await askedFor(row.agency_id, row.member_id, channel, address); const answer = row.kind === 'optout_confirmation' || row.kind === 'help_reply'; const agency = asked.discreet || asked.unsafeToText ? await loadAgency(row.agency_id) : null;
    if (channel === 'sms' && asked.unsafeToText && !answer) return finish(row, 'blocked', { error: 'This number belongs to a member it isn’t safe to text, so no text is sent to it.' });
    if (asked.discreet && agency) {
      const settings = messagingSettings(agency); const name = settings.discreetName?.trim(); discreet = true; html = null; body = neutralLinks(body);
      if (answer) body = body.replace(`${settings.displayName}: `, name ? `${name}: ` : '');
      else {
        const words = discreetWords(channel, row.kind === 'booking_code' ? 'code' : 'link', { text: body, name: settings.discreetName, phone: settings.helpPhone, onSite: asked.memberId ? await readsMessages(row.agency_id, { object: 'member', id: asked.memberId }) : false, lang: langOf(asked.lang), unsubscribeUrl: channel === 'email' ? `${publicApiUrl()}/api/messaging/unsubscribe/${unsubscribeToken(row.agency_id, address.toLowerCase())}` : null });
        if (!words) return finish(row, 'blocked', { error: channel === 'sms' && !name ? noName(agency) : `${discreetBecause(agency)}, and this message can’t be sent without its original content.` }); body = words.body; subject = words.subject;
      }
    }
  }
  // While email or texting is held for an agency, nothing reaches an address outside the server's test list: not a way to sign in, not a setup step.
  const held = !(await reachesOutside(row.agency_id, channel === 'sms' ? 'text' : 'email'));
  // Made-up people have made-up addresses. Such an agency emails only the test addresses the server's configuration names, and only those of a message's recipients.
  const listed = isTestAddress;
  const testing = held && channel === 'email' && listed(address) && Boolean(adapterFor('email')?.live);
  if (testing) copies = { cc: copies.cc.filter((c) => listed(c.address)), bcc: copies.bcc.filter((c) => listed(c.address)) };
  const adapter = held && !testing ? simulators[channel] : adapterFor(channel);
  // A vendor gets a person's name, number or words only once its agreement is on record (COMM-212, 213, 244). Staff sign-in mail is not about a member.
  const ownSales = channel === 'email' && !row.member_id && await isSalesWorkspace(row.agency_id);
  if (!held && !ownSales && adapter && adapter !== simulators[channel] && row.meta.staff !== true) {
    const without = vendorMissing((await loadAgency(row.agency_id))!.settings, channel) ?? await vendorProblem(row.agency_id, channel === 'sms' ? 'texting' : 'email', adapter.key);
    if (without) return finish(row, 'blocked', { error: without });
  }
  if (!adapter) return finish(row, 'blocked', { error: `${channel === 'sms' ? 'Texting' : 'Email'} is not connected yet.` });
  const thread = channel === 'email' && typeof row.meta.thread_id === 'string' ? (await query<{ id: string; queue_id: string | null }>(`select id, queue_id from o_conversation where id = $1`, [row.meta.thread_id]))[0] : null; const agency = thread ? await loadAgency(row.agency_id) : null;
  const sender = thread && agency ? await senderOf(agency, typeof row.meta.from_queue === 'string' ? { id: thread.id, queue_id: row.meta.from_queue } : thread) : null;
  // The mail program of the reader puts this answer under the email it answers.
  const [last] = thread ? await query<{ key: string }>(`select meta->>'provider_id' as key from msg_message where thread_id = $1 and channel = 'email' and direction = 'in' and meta->>'provider_id' like '<%>' order by created_at desc limit 1`, [thread.id]) : [];
  const answers: Record<string, string> = last ? { 'In-Reply-To': last.key, References: last.key } : {};
  const oneClick = copies.cc.length + copies.bcc.length === 0;
  const kept = Array.isArray(row.meta.files) ? await filesById(row.agency_id, row.meta.files as string[]) : []; const files: NonNullable<OutboundMessage['attachments']> = [];
  const shown = new Set(pictureIds(html));
  try { for (const file of kept) files.push({ filename: file.name, content_type: file.mime, content: await fileBytes(file), ...(shown.has(file.id) ? { cid: file.id } : {}) }); } catch { return finish(row, 'failed', { error: 'A file in this message couldn’t be read. Attach it again and send.' }); }
  if (Array.isArray(row.meta.files) && kept.length !== row.meta.files.length) return finish(row, 'failed', { error: 'A file in this message is missing. Attach it again and send.' });
  const headers = channel !== 'email' ? undefined : !oneClick ? answers : !system && row.meta.staff !== true && typeof row.meta.broadcast_id === 'string' ? (() => { const url = `${publicApiUrl()}/api/messaging/unsubscribe/${unsubscribeToken(row.agency_id, address.toLowerCase())}`; return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', ...answers }; })() : answers;
  // The answer to a STOP leaves from the number it was sent to; everything else from the number the person knows.
  const from = channel !== 'sms' ? null : typeof row.meta.from === 'string' ? row.meta.from : (await numberFor(row.agency_id, address))?.address ?? null;
  // The agency's logo and color, or SupportSync's own for what is about SupportSync itself, unless the message was written with formatting of its own or gives nothing away.
  const ownLook = channel === 'email' ? await loadAgency(row.agency_id) : null; const product = row.meta.product === true || OURS.has(row.kind ?? '') || (!row.member_id && ownLook !== null && platformInfo(ownLook).company);
  if (channel === 'email' && !html && !discreet) {
    const agency = ownLook; if (agency && !product) body = withNotice(agency, body);
    // The words of a conversation are a letter from one person to another: no title stands over them. A notice that something waits has one.
    const test = row.kind === 'template_test'; const letter = (row.kind === 'conversation' && row.meta.secret !== true && !['secure_prompt', 'sensitive'].includes(String(row.meta.purpose ?? '')));
    html = agency ? emailHtml(agency, body, publicApiUrl(), { product, mail: (row.meta.mail as Mail | undefined) ?? null, title: test ? (row.meta.title as string | null | undefined) ?? null : letter ? null : subject }) : null;
  }
  // Neither carrier takes a key against sending twice: a text or email handed over before the server stopped is never sent again by itself (COMM-274).
  if (channel === 'sms' || adapter.live) {
    if (row.meta.handed_over) return finish(row, 'failed', { error: `It may or may not have been sent: the system stopped while sending this ${channel === 'sms' ? 'text' : 'email'}. Check with the person before you send it again.` });
    await query(`update outbox_message set meta = meta || jsonb_build_object('handed_over', $2::text) where id = $1`, [row.id, now().toISOString()]);
  }
  // Written after the page with the logo is made from the same words: there the line stands under the name.
  if (ownLook && !row.html && !discreet && !product) body = withHeader(ownLook, body);
  const result = await adapter.send({ id: row.id, channel, to: address, subject, body, ...(from ? { from } : {}), attachments: discreet ? [] : [...(row.attachments ?? []), ...files], ...(channel === 'email' ? { html, cc: copies.cc.filter((c) => !c.to).map((c) => c.address), moreTo: copies.cc.filter((c) => c.to).map((c) => c.address), bcc: copies.bcc.map((c) => c.address), ...(discreet ? { fromName: messagingSettings((await loadAgency(row.agency_id))!).discreetName ?? 'Notifications', replyTo: null } : { fromName: sender?.name ?? null, replyTo: sender?.replyTo ?? null, fromAddress: await fromAddressOf(await loadAgency(row.agency_id), { discreet, kind: row.kind, product: row.meta.product === true }) }) } : {}), statusCallbackUrl: channel === 'sms' && adapter.live ? `${publicApiUrl()}/api/messaging/webhooks/twilio/status` : null, headers }, fetchImpl);
  await heardFrom(row.agency_id, channel, result).catch(logFailure('Messaging connections'));
  if (result.ok) {
    await finish(row, result.status === 'delivered' ? 'delivered' : 'sent', { providerId: result.providerId, simulated: result.simulated, body, subject });
    for (const listener of deliveredListeners) await listener({ agencyId: row.agency_id, channel, address, memberId: row.member_id, userId: row.user_id ?? row.created_by, kind: row.kind, messageId: typeof row.meta.message_id === 'string' ? row.meta.message_id : null, broadcast: typeof row.meta.broadcast_id === 'string', simulated: result.simulated, outboxId: row.id }).catch(() => undefined);
    return;
  }
  if (result.retry && row.attempts < MAX_ATTEMPTS) {
    await query(`update outbox_message set next_attempt_at = $2, error = $3, meta = meta - 'handed_over' where id = $1`, [row.id, new Date(now().getTime() + retryDelayMs(row.attempts)), result.error]);
    return;
  }
  return finish(row, 'failed', { error: result.error ?? 'The message could not be delivered.' });
}

/** Delivers messages whose time has come. Rows are leased for five minutes so two servers never send the same one. */
export async function deliverDue(limit = 25, fetchImpl?: typeof fetch): Promise<number> {
  const at = now();
  const rows = await query<OutboxRow>(
    `update outbox_message set attempts = attempts + 1, next_attempt_at = $2
      where id in (select id from outbox_message where status = 'queued' and coalesce(next_attempt_at, scheduled_at, send_after, created_at) <= $1 order by created_at limit ${Math.floor(limit)} for update skip locked)
      returning id, agency_id, channel, "to", to_address, subject, body, status, kind, attempts, meta, attachments, member_id, user_id, created_by, related_id, scheduled_at, cc, bcc, html`,
    [at, new Date(at.getTime() + 5 * 60_000)]);
  for (const row of rows) {
    try { await inAgency(row.agency_id, () => deliverOne({ ...row, meta: row.meta ?? {} }, fetchImpl)); }
    catch (error) { await query(`update outbox_message set next_attempt_at = $2, error = $3 where id = $1 and status = 'queued'`, [row.id, new Date(now().getTime() + retryDelayMs(row.attempts)), error instanceof Error ? error.message.slice(0, 300) : 'Unexpected error']); }
  }
  return rows.length;
}

/** What a carrier says happened after it accepted a message. */
export const recordDeliveryStatus = (providerId: string, status: 'sent' | 'delivered' | 'failed', error: string | null): Promise<boolean> => openTags('messages', () => deliveryStatus(providerId, status, error));
async function deliveryStatus(providerId: string, status: 'sent' | 'delivered' | 'failed', error: string | null): Promise<boolean> {
  const rows = await query<OutboxRow>(`select id, agency_id, channel, "to", to_address, subject, body, status, kind, attempts, meta, attachments, member_id, user_id, created_by from outbox_message where provider_id = $1 limit 1`, [providerId]);
  const row = rows[0];
  if (!row) return false;
  // A dead address, or a person who marked the email as unwanted, gets no more email (SCRM-154).
  const stop = row.channel === 'email' && status === 'failed' ? /unwanted/i.test(error ?? '') ? 'complaint' : /bounced/i.test(error ?? '') ? 'bounce' : null : null;
  if (stop && row.to_address) {
    const address = row.to_address.toLowerCase();
    await inAgency(row.agency_id, async () => {
      await query(`insert into msg_optout (agency_id, channel, address, opted_out_at, keyword, source) values ($1,'email',$2,$3,$4,$4) on conflict do nothing`, [row.agency_id, address, now(), stop]);
      await query(`update o_contact set email_opt_out = true, updated_at = $3 where agency_id = $1 and lower(email) = $2 and deleted_at is null`, [row.agency_id, address, now()]);
    });
  }
  if (row.status === 'delivered' || (row.status === status && status !== 'failed')) return true;
  await inAgency(row.agency_id, () => finish({ ...row, meta: row.meta ?? {} }, status, { error }));
  return true;
}

/** A notice from the email service about an email it took, named by the service's reference or by ours. Answers whose it was, for a complaint. */
export const recordMailNotice = (ids: string[], status: 'delivered' | 'failed', error: string | null): Promise<{ agencyId: string; address: string } | null> => openTags('messages', async () => {
  const [row] = await query<{ agency_id: string; provider_id: string | null; to: string; to_address: string | null }>(`select agency_id, provider_id, "to", to_address from outbox_message where channel = 'email' and (provider_id = any($1) or id::text = any($1)) limit 1`, [ids]);
  if (!row?.provider_id) return null;
  await deliveryStatus(row.provider_id, status, error);
  return { agencyId: row.agency_id, address: row.to_address ?? row.to };
});

/** Wakes snoozed conversations, warns before a reply is late, closes long-quiet conversations when the agency asks for that. */
export async function housekeeping(): Promise<void> {
  const at = now();
  await askApprovals(); await startDueWording();
  const woke = await query<{ id: string; agency_id: string; assignee_id: string | null; subject: string; unanswered: boolean }>(`update o_conversation set snoozed_until = null, updated_at = $1 where snoozed_until <= $1 and deleted_at is null returning id, agency_id, assignee_id, subject, (last_inbound_at is null or last_inbound_at < last_message_at) as unanswered`, [at]);
  for (const t of woke) await inAgency(t.agency_id, async () => {
    await addEvent(t.agency_id, t.id, 'The snooze ended.', null);
    await notify(t.agency_id, t.assignee_id, { event: 'message.unsnoozed', kind: 'message', title: t.unanswered ? 'No reply yet in a conversation you snoozed' : 'A snoozed conversation is back in your inbox', link: `/inbox?c=${t.id}` });
  });
  const waiting = await query<{ id: string; agency_id: string; assignee_id: string | null; queue_id: string | null; member_id: string | null; subject: string; waiting_since: Date; first_response_due_at: Date; notified: string | null; notified_for: string | null; waiting_key: string }>(
    `select id, agency_id, assignee_id, queue_id, member_id, subject, waiting_since, first_response_due_at, custom->>'sla_notified' as notified, custom->>'sla_notified_for' as notified_for, waiting_since::text as waiting_key from o_conversation
      where waiting_since is not null and first_response_due_at is not null and status <> 'closed' and deleted_at is null and spam_at is null and trashed_at is null and merged_into_id is null order by first_response_due_at limit 500`);
  for (const t of waiting) await inAgency(t.agency_id, async () => {
    const sla = slaState({ waitingSince: t.waiting_since, dueAt: t.first_response_due_at, respondedAt: null }, at);
    if (sla.state !== 'warning' && sla.state !== 'breached') return;
    if (t.notified_for === t.waiting_key && (t.notified === sla.state || t.notified === 'breached')) return;
    await query(`update o_conversation set custom = coalesce(custom, '{}'::jsonb) || jsonb_build_object('sla_notified', $2::text, 'sla_notified_for', waiting_since::text) where id = $1`, [t.id, sla.state]);
    const who = t.assignee_id ? [t.assignee_id] : t.queue_id ? ((await query<{ member_ids: string[] | null }>(`select member_ids from o_message_queue where id = $1`, [t.queue_id]))[0]?.member_ids ?? []) : [];
    await notifyMany(t.agency_id, who, { event: 'message.sla', kind: 'message', urgent: sla.state === 'breached', title: sla.state === 'breached' ? 'A reply is overdue' : `Reply due in ${Math.max(1, sla.minutesLeft ?? 0)} min`, link: `/inbox?c=${t.id}` });
    if (sla.state !== 'breached') return;
    // A member who waits past the target is the supervisor's concern too: of the person it is assigned to, else of the agency.
    const boss = t.member_id ? await supervisorFor(t.agency_id, t.assignee_id ?? (await query<{ cm: string | null }>(`select care_manager_id as cm from o_member where id = $1`, [t.member_id]))[0]?.cm) : null;
    if (t.member_id) await query(`update o_conversation set escalated_at = $2 where id = $1`, [t.id, at]);
    await addEvent(t.agency_id, t.id, `The reply target for this conversation has passed.${boss ? ' The supervisor was told.' : ''}`, null);
    if (boss && !who.includes(boss)) await notify(t.agency_id, boss, { event: 'message.escalated', kind: 'message', urgent: true, title: 'A member is waiting past the reply target', link: `/inbox?view=escalated&c=${t.id}` });
  });
  await urgentFollowUps().catch(logFailure('Unanswered urgent messages'));
  const ruled = await query<{ agency_id: string }>(`select distinct agency_id from msg_rule where active and "when"->>'trigger' = 'unanswered'`);
  for (const a of ruled) await inAgency(a.agency_id, () => unansweredRules(a.agency_id)).catch(logFailure('Rules for waiting messages'));
  const agencies = await query<{ id: string; name: string; phone: string | null; settings: Record<string, unknown> }>(`select id, name, phone, settings from agency where settings->'messaging'->>'autoCloseDays' is not null`);
  for (const a of agencies) await inAgency(a.id, async () => {
    const days = Number(messagingSettings(a).autoCloseDays);
    if (!days || days < 1) return;
    const closed = await query<{ id: string }>(`update o_conversation set status = 'closed', closed_at = $2, waiting_since = null where agency_id = $1 and status = 'pending' and waiting_since is null and deleted_at is null and id not in ${crisisThreadsSql()} and coalesce(last_message_at, created_at) < $3 returning id`, [a.id, at, new Date(at.getTime() - days * 86400_000)]);
    for (const c of closed) await addEvent(a.id, c.id, `Closed automatically after ${count(days, 'day')} with no reply.`, null);
  });
  await query(`delete from msg_presence where at < $1`, [new Date(at.getTime() - 10 * 60_000)]);
}

let timers: Job[] = [];
const TICK_SECONDS = 5;

export function startSender(log: { warn: (o: object, m: string) => void }): void {
  if (timers.length) return;
  startCrisisJobs();
  let busy = false; let slowBusy = false; let lastDigest = 0;
  const guard = (name: string, run: () => Promise<unknown>) => run().catch((error) => { log.warn({ err: String(error) }, `messaging job failed: ${name}`); });
  timers.push(every(() => {
    if (busy) return Promise.resolve();
    busy = true;
    return guard('deliver', async () => { await tickBroadcasts(TICK_SECONDS); await deliverDue(); }).finally(() => { busy = false; });
  }, TICK_SECONDS * 1000));
  timers.push(every(() => {
    if (slowBusy) return Promise.resolve();
    slowBusy = true;
    return guard('housekeeping', async () => {
      await housekeeping(); await watchConnections();
      if (Date.now() - lastDigest > 10 * 60_000) { lastDigest = Date.now(); await sendDigests(); }
    }).finally(() => { slowBusy = false; });
  }, 60_000));
}

export function stopSender(): void {
  for (const t of timers) t.stop();
  timers = [];
}
