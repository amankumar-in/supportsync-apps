// A text or email of an automation rule or a sequence. It goes out through `sendToPerson` like every other; this finds the person behind an
// address and puts what was sent on the timeline of a lead or partner contact.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { HttpError } from '../../lib/errors.js';
import { peopleOnAddress } from './people.js';
import { sendToPerson, type SendToPerson } from './send.js';
import { onDelivered } from './sender.js';

export interface AutomaticInput {
  /** The person on file. Without one, the address must belong to exactly one person on file. */
  person?: { object: string; id: string } | null; address?: string | null;
  channel: 'sms' | 'email'; subject?: string | null; body: string;
  /** The wording was approved by someone who may do that. Texts may need it. */
  approved: boolean;
  /** Many people get this wording: the rules for lists apply too. */
  bulk?: boolean;
  about?: { object: string; id: string }; key?: string; dryRun?: boolean;
}
export interface AutomaticResult { outboxId: string | null; reason: string | null; sendAt: Date | null }

const toOf = (p: { object: string; id: string }): SendToPerson['to'] | null => (p.object === 'member' ? { memberId: p.id } : p.object === 'member_contact' ? { helperId: p.id } : p.object === 'lead' ? { leadId: p.id } : p.object === 'contact' ? { contactId: p.id } : null);

export async function sendAutomatic(agencyId: string, input: AutomaticInput): Promise<AutomaticResult> {
  const refuse = (reason: string): AutomaticResult => ({ outboxId: null, reason, sendAt: null });
  let person = input.person ?? null;
  if (!person && input.address) {
    const found = await peopleOnAddress(agencyId, input.channel, input.channel === 'email' ? input.address.trim().toLowerCase() : input.address);
    if (found.length > 1) return refuse('More than one person has this address. Choose the person instead.');
    person = found[0] ? { object: found[0].object, id: found[0].id } : null;
  }
  const to = person && toOf(person); if (!to) return refuse('This address is not matched to a person on file.');
  try {
    const answer = await sendToPerson({ agencyId, userId: null, to, channel: input.channel, use: 'workflow_notice', words: input.body, subject: input.subject ?? undefined, approved: input.approved, bulk: input.bulk, about: input.about, key: input.key, ask: input.dryRun });
    return answer.sent ? { outboxId: answer.messageId, reason: null, sendAt: answer.at } : refuse(answer.reasons.join(' '));
  } catch (error) { if (error instanceof HttpError && error.statusCode === 404) return refuse('This record no longer exists.'); throw error; }
}

/** What was sent without anybody pressing Send stands on the timeline. It is not a contact by staff: the first response is still owed. */
onDelivered(async (event) => {
  await query(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at)
     select agency_id, meta->>'person_object', (meta->>'person_id')::uuid, channel, coalesce(meta->>'staff_subject', 'Automatic text message'), meta->>'staff_body', jsonb_build_object('automatic', true, 'outbox_id', id), false, $2, null, $2, $2
       from outbox_message o where id = $1 and kind = 'workflow_notice' and meta->>'person_object' in ('lead', 'contact') and not exists (select 1 from activity a where a.agency_id = o.agency_id and a.meta->>'outbox_id' = o.id::text)`, [event.outboxId, now()]);
});
