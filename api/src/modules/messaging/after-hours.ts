// What happens to a message that arrives while the office is closed: the reply target counts from the next opening, and the team inbox may answer once with a template.
// Precedent: office hours and the away reply of Front and Intercom.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { fieldError, logFailure } from '../../lib/errors.js';
import { agencySetup } from '../workflow/store.js';
import { closedSpan, readHours, type Office } from './hours.js';
import type { Person } from './people.js';
import { sendToPerson } from './send.js';
import { addEvent, renderFor, templatesFor } from './service.js';
import { messagingSettings } from './settings.js';

/** The hours of a team inbox, or the agency's. Null when none are set: then the office counts as always open. */
export async function officeOf(agency: Pick<AgencyRow, 'id' | 'name' | 'phone' | 'settings' | 'timezone'>, queueHours: unknown): Promise<Office | null> {
  const hours = readHours(queueHours) ?? readHours(messagingSettings(agency).officeHours); if (!hours) return null;
  return { hours, zone: agency.timezone || 'America/Los_Angeles', holidays: (await agencySetup(agency.id)).calendar.holidays };
}

/** What an after-hours reply may be: approved words that say nothing private and wait for nobody. */
export async function checkTemplate(agencyId: string, id: string): Promise<void> {
  const t = (await templatesFor(agencyId, null)).find((x) => x.id === id);
  if (!t || t.active === false || t.scope === 'personal') throw fieldError('after_hours_template_id', 'Choose a template that is in use and that everyone at the agency can see.');
  if (t.approved !== true) throw fieldError('after_hours_template_id', `The template “${t.name}” is not approved for sending yet.`);
  if (t.purpose !== 'operational') throw fieldError('after_hours_template_id', 'Choose a template for an operational notice.');
}

/** Answers a message that came in while the office is closed, at most once in each closed time, with the approved template of its team inbox. Every sending rule applies. */
export async function afterHoursReply(agency: AgencyRow, threadId: string, input: { channel: 'sms' | 'email' | 'secure'; participantId: string; person: Person | null }): Promise<void> {
  const [q] = await query<{ hours: unknown; template: string | null }>(`select q.office_hours as hours, q.after_hours_template_id as template from o_conversation t join o_message_queue q on q.id = t.queue_id and q.deleted_at is null where t.id = $1 and t.agency_id = $2`, [threadId, agency.id]);
  if (!q?.template || !input.person) return;
  const office = await officeOf(agency, q.hours); const at = now(); const span = office && closedSpan(office, at); if (!span) return;
  const [before] = await query(`select 1 from msg_message where thread_id = $1 and (meta ->> 'after_hours' = 'true' or channel = 'event' and body like 'No after-hours reply%') and created_at >= $2 limit 1`, [threadId, span.since ?? new Date(0)]); if (before) return;
  const say = (text: string) => addEvent(agency.id, threadId, text, null);
  const row = (body: string, status: string, outboxId: string | null) => query<{ id: string }>(
    `insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_name, recipient_participant_id, body, status, meta, outbox_id, template_id, created_at, sent_at) values ($1,$2,'out',$3,'system',$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [agency.id, threadId, input.channel, messagingSettings(agency).displayName, input.participantId, body, status, JSON.stringify({ after_hours: true }), outboxId, q.template, at, status === 'sent' ? at : null]);
  if (input.channel === 'secure') {
    const templates = await templatesFor(agency.id, null); const t = templates.find((x) => x.id === q.template); if (!t || t.active === false || t.approved !== true) return say('No after-hours reply: the template is not approved.');
    const r = await renderFor(agency, templates, t.id, input.person, null); await row(r.body, 'sent', null); return;
  }
  const answer = await sendToPerson({ agencyId: agency.id, userId: null, to: { person: { object: input.person.object, id: input.person.id } }, channel: input.channel, use: 'after_hours', templateId: q.template, about: { object: 'conversation', id: threadId }, notAfter: span.until,
    // The person wrote a moment ago, so the agency's quiet hours do not hold the answer. Hours that the person asked for still do.
    ...(input.person.quietStart ? {} : { urgent: 'Answer to a message that came in a moment ago' }), key: `${threadId}:${span.since?.toISOString() ?? 'closed'}` });
  if (!answer.sent) return say(`No after-hours reply. ${answer.reasons.join(' ')}`);
  if (answer.again || !answer.messageId) return;
  const [out] = await query<{ body: string }>(`select body from outbox_message where id = $1`, [answer.messageId]); const [message] = await row(out!.body, answer.at ? 'scheduled' : 'queued', answer.messageId);
  await query(`update outbox_message set meta = meta || $2::jsonb where id = $1`, [answer.messageId, JSON.stringify({ message_id: message!.id, thread_id: threadId })]);
}
export const afterHours = (...input: Parameters<typeof afterHoursReply>): Promise<unknown> => afterHoursReply(...input).catch(logFailure('After-hours reply'));
