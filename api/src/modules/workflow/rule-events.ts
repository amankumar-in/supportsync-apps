// What the product does that an automation rule can start from, by a name people know: "Eligibility check finished", "Form completed". Most are a save of a record, read here once;
// a message and a comment are written without one and are looked up every minute (automation.ts).
import { query } from '../../db/client.js';
import type { TriggerEvent } from './conditions.js';

export interface RuleEvent { key: string; label: string; object: string; /** The event happened with this save. */ when?: (e: TriggerEvent) => boolean; /** The rule may name one form. */ form?: true }
const turned = (field: string, ...values: string[]) => (e: TriggerEvent): boolean => (e.type === 'created' ? values.includes(String(e.record[field] ?? '')) : e.type === 'updated' && values.includes(String(e.changes[field]?.to ?? '')) && !values.includes(String(e.changes[field]?.from ?? '')));
const filled = (field: string) => (e: TriggerEvent): boolean => Boolean(e.record[field]) && (e.type === 'created' || (e.type === 'updated' && field in e.changes && !e.changes[field]!.from));

export const RULE_EVENTS: RuleEvent[] = [
  { key: 'form_completed', label: 'Form completed', object: 'form_response', form: true, when: filled('completed_at') },
  { key: 'form_signed', label: 'Form signed', object: 'form_response', form: true, when: turned('status', 'signed') },
  { key: 'note_signed', label: 'Note signed', object: 'note', when: turned('status', 'signed') },
  { key: 'note_waiting', label: 'Note waits for a co-signature', object: 'note', when: turned('status', 'pending_cosign') },
  { key: 'eligibility_finished', label: 'Eligibility check finished', object: 'eligibility_check', when: (e) => { const done = (v: unknown) => Boolean(v) && !['pending', 'running', 'queued'].includes(String(v)); return e.type === 'created' ? done(e.record.status) : e.type === 'updated' && done(e.changes.status?.to) && !done(e.changes.status?.from); } },
  { key: 'authorization_decided', label: 'Authorization decided', object: 'authorization', when: turned('status', 'approved', 'partial', 'denied') },
  { key: 'document_signed', label: 'Document signed by everyone', object: 'signature_request', when: turned('status', 'completed') },
  { key: 'signature_declined', label: 'Signature declined', object: 'signature_request', when: turned('status', 'declined') },
  { key: 'appointment_missed', label: 'Appointment missed', object: 'calendar_event', when: turned('status', 'no_show') },
  { key: 'appointment_cancelled', label: 'Appointment canceled', object: 'calendar_event', when: turned('status', 'cancelled_by_member', 'cancelled_by_agency') },
  { key: 'enrollment_confirmed', label: 'Enrollment confirmed', object: 'episode', when: filled('enrolled_on') },
  { key: 'case_closed', label: 'Case closed', object: 'episode', when: filled('closed_on') },
  { key: 'referral_accepted', label: 'Referral accepted', object: 'referral', when: turned('status', 'converted') },
  { key: 'message_received', label: 'Message received', object: 'conversation' },
];
export const ruleEvent = (key: string): RuleEvent | undefined => RULE_EVENTS.find((e) => e.key === key);
export const eventFits = (key: string, object: string, form: string | undefined, e: TriggerEvent): boolean => { const event = ruleEvent(key); return Boolean(event && event.object === object && event.when?.(e) && (!form || e.record.form_key === form)); };

/** Conversations that received a message, and tasks that got a comment, since the given moment, each with a key that is used once. */
export const freshMessages = (agencyId: string, since: Date) => query<{ id: string; key: string; by: string | null }>(`select id, 'msg:' || id || ':' || extract(epoch from last_inbound_at)::bigint as key, null as by from o_conversation where agency_id = $1 and deleted_at is null and last_inbound_at > $2 order by last_inbound_at limit 500`, [agencyId, since]);
/** Not the ones that rules write themselves. */
export const freshComments = (agencyId: string, since: Date, system: string) => query<{ id: string; key: string; by: string | null }>(`select record_id as id, 'comment:' || id as key, user_id as by from activity where agency_id = $1 and object = 'task' and type = 'comment' and created_at > $2 and user_id is distinct from $3 order by created_at limit 500`, [agencyId, since, system]);
