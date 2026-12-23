// A text or email that no person presses Send for: an automation rule, an acknowledgement, a step of a sequence. One way out for all of
// them, with the same rules as every other message (`decide`), checked again when it leaves. What may not go is kept with its reason.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { onDelivered } from './sender.js';
import { loadPerson, peopleOnAddress, type Person } from './people.js';
import { decide, logBlocked } from './service.js';
import { loadAgency } from './settings.js';

export interface AutomaticInput {
  /** The person on file. Without one, the address must belong to exactly one person on file. */
  person?: { object: string; id: string } | null; address?: string | null;
  channel: 'sms' | 'email'; subject?: string | null; body: string;
  /** The wording was approved by someone who may do that. Texts may need it. */
  approved: boolean;
  /** Many people get this wording: the rules for lists apply too. */
  bulk?: boolean;
  /** What sent it, such as "automation", with the record it is about. */
  dryRun?: boolean;
  kind: string; related?: { object: string; id: string } | null; meta?: Record<string, unknown>;
}
export interface AutomaticResult { outboxId: string | null; reason: string | null; sendAt: Date | null }

export async function sendAutomatic(agencyId: string, input: AutomaticInput): Promise<AutomaticResult> {
  const refuse = (reason: string): AutomaticResult => ({ outboxId: null, reason, sendAt: null });
  const agency = await loadAgency(agencyId);
  if (!agency) return refuse('This agency no longer exists.');
  let person: Person | null = null;
  if (input.person) person = await loadPerson(agencyId, input.person.object, input.person.id);
  else if (input.address) {
    const found = await peopleOnAddress(agencyId, input.channel, input.channel === 'email' ? input.address.trim().toLowerCase() : input.address);
    if (found.length > 1) return refuse('More than one person has this address. Choose the person instead.');
    if (found[0]) person = await loadPerson(agencyId, found[0].object, found[0].id);
  }
  if (!person) return refuse(input.person ? 'This record no longer exists.' : 'This address is not matched to a person on file.');
  const recipients = input.bulk ? 2 : 1;
  const built = await decide(agency, { person, channel: input.channel, purpose: 'operational', body: input.body, subject: input.subject, fromApprovedTemplate: input.approved, recipients });
  const reasons = [...built.decision.reasons, ...(built.connectionReason ? [built.connectionReason] : [])];
  const refused = built.decision.outcome === 'block' || Boolean(built.connectionReason);
  if (input.dryRun) return refused ? refuse(reasons.join(' ')) : { outboxId: null, reason: null, sendAt: built.decision.sendAt };
  if (refused) {
    await logBlocked({ agencyId, channel: input.channel, address: built.address, person, purpose: 'operational', outcome: 'blocked', reasons, checks: built.decision.checks, userId: null });
    return refuse(reasons.join(' '));
  }
  const [row] = await query<{ id: string }>(
    `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_object, related_id, member_id, kind, meta, scheduled_at, next_attempt_at, created_at)
     values ($1,$2,$3,$3,$4,$5,'queued',$6,$7,$8,$9,$10,$11,$11,$12) returning id`,
    [agencyId, input.channel, built.address, built.outside?.subject ?? input.subject ?? null, built.outside?.body ?? input.body, input.related?.object ?? person.object, input.related?.id ?? person.id, person.memberId, input.kind,
      JSON.stringify({ ...input.meta, automatic: true, person_object: person.object, person_id: person.id, purpose: 'operational', recipients, staff_body: input.body, staff_subject: input.subject ?? null, from_template: input.approved, recheck: true }), built.decision.sendAt, now()]);
  return { outboxId: row!.id, reason: null, sendAt: built.decision.sendAt };
}

/** The person's timeline shows what was sent without anybody pressing Send. It is not a contact by staff: the first response is still owed. */
onDelivered(async (event) => {
  if (!event.outboxId) return;
  await query(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at)
     select agency_id, meta->>'person_object', (meta->>'person_id')::uuid, channel, coalesce(subject, 'Automatic text message'), meta->>'staff_body', jsonb_build_object('automatic', true, 'outbox_id', id), false, $2, null, $2, $2
       from outbox_message where id = $1 and meta->>'automatic' = 'true' and not exists (select 1 from activity a where a.agency_id = outbox_message.agency_id and a.meta->>'outbox_id' = outbox_message.id::text)`, [event.outboxId, now()]);
});
