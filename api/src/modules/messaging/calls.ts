// What reaches a conversation without being written in it: a phone call that staff log, a fax and a voicemail (COMM-002). Each is a message of its own
// channel, so that the whole contact with a person reads in one place. Precedent: Front's calls and Zendesk Talk, where a call stands in the ticket.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { picklistOptions } from '../../platform/engine.js';
import { loadPerson, normalizeAddress } from './people.js';
import { markRead, participantsOf, refreshDue, threadFor, touchThread, type MessageRow } from './service.js';

const T = 'o_conversation';
/** Outcomes in which somebody was spoken to: they answer what was waiting. */
const SPOKEN = ['reached', 'reached_helper', 'declined', 'booked', 'do_not_call', 'refused_contact'];

defineAction({
  name: 'log_conversation_call', title: 'Log a call', effect: 'change', permission: ['conversation.edit'], description: 'Writes a phone call into a conversation: who called, when, what came of it and how long it took. A call to a member also counts as an outreach attempt.',
  input: z.object({
    thread_id: z.string().uuid().describe('The conversation.'), direction: z.enum(['out', 'in']).describe('out when staff called, in when the person called.'), at: z.string().describe('When the call was.'),
    outcome: z.string().min(1, 'Outcome is required.').max(60).describe('What came of it, a value of the list “outreach_outcome”.'), minutes: z.number().int().min(0).max(600).nullable().optional().describe('How long it took, in minutes.'),
    number: z.string().max(40).nullable().optional().describe('The number that was called or that called.'), note: z.string().trim().max(4000).nullable().optional().describe('What was said.'),
    consent_exception: z.string().trim().max(500).nullable().optional().describe('Why the call was made although the member had not agreed to calls or voicemail. Only when asked for.'),
  }),
  run: async (ctx, i) => {
    const thread = await threadFor(ctx, i.thread_id, 'edit'); if (thread.merged_into_id) throw badRequest('This conversation was merged into another one. Log the call there.');
    const at = new Date(i.at); if (Number.isNaN(at.getTime())) throw fieldError('at', 'Enter the date and time of the call.');
    if (at.getTime() > now().getTime() + 5 * 60_000) throw fieldError('at', 'The time of the call cannot be in the future.');
    const outcome = (await picklistOptions(ctx.agency.id, 'outreach_outcome')).find((o) => o.value === i.outcome && o.active !== false); if (!outcome) throw fieldError('outcome', 'Choose what came of the call.');
    const everyone = await participantsOf(thread.id); const them = everyone.find((p) => p.kind !== 'staff' && p.is_primary) ?? everyone.find((p) => p.kind !== 'staff'); if (!them) throw badRequest('Add the person this conversation is with before logging a call.');
    const person = them.ref_object && them.ref_id ? await loadPerson(ctx.agency.id, them.ref_object, them.ref_id) : null;
    const id = randomUUID(); const number = i.number?.trim() ? normalizeAddress('sms', i.number) ?? i.number.trim() : null; let attempt: string | null = null; let next: Array<{ label: string; path: string }> = [];
    // One call, one entry: the attempt to reach the member names this message, and the communication log shows it from here.
    if (i.direction === 'out' && person?.kind === 'member' && ctx.can('outreach_attempt.create')) {
      const { logContact } = await import('../casework/contact.js');
      const logged = await logContact(ctx, person.id, { method: 'phone', outcome: i.outcome, attemptedAt: at.toISOString(), minutes: i.minutes ?? null, contactUsed: number, comment: i.note || null, source: 'conversation', messageId: id, consentException: i.consent_exception ?? null });
      attempt = String(logged.attempt.id); next = logged.next;
    }
    const counts = outcome.counts_as ?? outcome.value; const inward = i.direction === 'in';
    await query(`insert into msg_message (id, agency_id, thread_id, direction, channel, author_kind, author_user_id, author_ref_id, author_name, recipient_participant_id, to_address, from_address, body, status, purpose, meta, created_at, sent_at, staff_opened_at)
        values ($1,$2,$3,$4,'call',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16,$17)`,
      [id, ctx.agency.id, thread.id, i.direction, inward ? them.kind : 'staff', inward ? null : ctx.user.id, inward ? them.ref_id : null, inward ? them.name : ctx.user.name, inward ? null : them.id, inward ? null : number, inward ? number : null, i.note ?? '',
        inward ? 'received' : 'sent', thread.sensitive ? 'sensitive' : 'operational', JSON.stringify({ call: { outcome: outcome.label, minutes: i.minutes ?? null, logged_by: ctx.user.name }, ...(attempt ? { attempt_id: attempt } : {}) }), at, inward ? now() : null]);
    // A call entered later than it was does not push newer messages out of the list.
    if (!thread.last_message_at || at >= new Date(thread.last_message_at)) await touchThread(thread.id, { direction: i.direction, channel: 'call', body: i.note || `Call: ${outcome.label}`, at });
    else await query(`update ${T} set message_count = coalesce(message_count, 0) + 1, updated_at = $2 where id = $1`, [thread.id, now()]);
    if (SPOKEN.includes(counts) && thread.waiting_since && new Date(thread.waiting_since) <= at) await query(`update ${T} set waiting_since = null, escalated_at = null, first_responded_at = coalesce(first_responded_at, $2) where id = $1`, [thread.id, at]);
    if (person && ['lead', 'contact', 'organization'].includes(person.object)) await (await import('../../routes/crm.js')).touchLastContact(ctx.agency.id, person.object, person.id, 'call', at);
    await markRead(ctx, thread.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'message', object: 'conversation', recordId: thread.id, summary: inward ? 'Logged a call from the person' : 'Logged a call' });
    return { id, attempt_id: attempt, next };
  },
});

/** A fax or a voicemail stands in its conversation as a message from outside, waiting for an answer like any other. */
export async function keepReceived(agencyId: string, threadId: string, input: { channel: 'fax' | 'voicemail'; from: string; to: string; body: string; file: MessageRow['attachments'][number] }): Promise<string> {
  const at = now(); const them = (await participantsOf(threadId)).find((p) => p.kind !== 'staff') ?? null;
  const [row] = await query<{ id: string }>(`insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_ref_id, author_name, from_address, to_address, body, status, attachments, created_at, sent_at)
      values ($1,$2,'in',$3,$4,$5,$6,$7,$8,$9,'received',$10,$11,$11) returning id`, [agencyId, threadId, input.channel, them?.kind ?? 'unknown', them?.ref_id ?? null, them?.name ?? input.from, normalizeAddress('sms', input.from) ?? input.from, input.to, input.body, JSON.stringify([input.file]), at]);
  await touchThread(threadId, { direction: 'in', channel: input.channel, body: input.body, at });
  await query(`update ${T} set status = 'open', last_inbound_at = $2, waiting_since = coalesce(waiting_since, $2) where id = $1`, [threadId, at]);
  await refreshDue(agencyId, threadId);
  return row!.id;
}
