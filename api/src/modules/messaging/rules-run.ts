// Rules that act on a message that arrives, or on one that waits without a reply (COMM-076, 078). The rules for new conversations run in
// autoAssign; these run beside them. An automatic reply is an approved template and goes through the same sending rules as any message.
// Precedent: Front rules (trigger, conditions, actions).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { logFailure } from '../../lib/errors.js';
import { openTags } from '../../db/scope.js';
import { officeOf } from './after-hours.js';
import { closedSpan } from './hours.js';
import type { Person } from './people.js';
import { matchAssignRule, type AssignRule } from './rules.js';
import { sendToPerson } from './send.js';
import { addEvent, assignRules, assignThread, type ThreadRow } from './service.js';

export async function officeOpenAt(agencyId: string, queueId: string | null): Promise<boolean> {
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]);
  const [q] = queueId ? await query<{ office_hours: unknown }>(`select office_hours from o_message_queue where id = $1 and agency_id = $2`, [queueId, agencyId]) : [];
  const office = agency ? await officeOf(agency, q?.office_hours) : null;
  return !office || !closedSpan(office, now());
}

/** What a rule does beyond choosing the owner of a new conversation. */
export async function applyRule(agencyId: string, thread: ThreadRow, rule: AssignRule, facts: { channel: string; person: Person | null }, key: string): Promise<void> {
  const then = rule.then;
  if (then.priority || then.tags?.length) await query(`update o_conversation set priority = coalesce($2, priority), tags = (select array(select distinct unnest(coalesce(tags, '{}') || $3::text[]))) where id = $1`, [thread.id, then.priority ?? null, then.tags ?? []]);
  const private_ = thread.sensitive || (thread as { sensitive_tags?: string[] | null }).sensitive_tags?.length;
  if (then.replyTemplateId && !private_ && facts.person && (facts.channel === 'sms' || facts.channel === 'email')) {
    const answer = await sendToPerson({ agencyId, userId: null, to: { person: { object: facts.person.object, id: facts.person.id } }, channel: facts.channel, use: 'rule_reply', templateId: then.replyTemplateId, about: { object: 'conversation', id: thread.id }, key: `${thread.id}:${rule.id}:${key}` });
    if (!answer.sent) await addEvent(agencyId, thread.id, `The rule “${rule.name}” did not reply. ${answer.reasons[0] ?? ''}`, null);
    else if (!answer.again) await addEvent(agencyId, thread.id, `The rule “${rule.name}” sent its reply.`, null);
  }
}

const zoneOf = async (agencyId: string) => (await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]))[0]!.timezone;
export const timeAt = (zone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now());
export async function setReplyTarget(agencyId: string, threadId: string, minutes: number): Promise<void> {
  await query(`update o_conversation set custom = coalesce(custom, '{}'::jsonb) || jsonb_build_object('target_minutes', $2::int) where id = $1 and agency_id = $3`, [threadId, minutes, agencyId]);
  await (await import('./service.js')).refreshDue(agencyId, threadId);
}

/** What staff did: sent a message, gave the conversation to somebody, or added a label (COMM-076). A rule's own changes start no rule. */
export async function eventRules(agencyId: string, threadId: string, trigger: 'sent' | 'assigned' | 'tagged', added: string[] = [], body = ''): Promise<void> {
  const rules = await assignRules(agencyId); if (!rules.some((r) => r.active && r.when.trigger === trigger)) return;
  const [thread] = await query<ThreadRow>(`select * from o_conversation where id = $1 and agency_id = $2`, [threadId, agencyId]); if (!thread) return;
  const [p] = await query<{ ref_object: string | null; ref_id: string | null }>(`select ref_object, ref_id from msg_participant where thread_id = $1 and kind <> 'staff' order by is_primary desc limit 1`, [threadId]);
  const person = p?.ref_object && p.ref_id ? await (await import('./people.js')).loadPerson(agencyId, p.ref_object, p.ref_id) : null;
  const zone = await zoneOf(agencyId);
  const rule = matchAssignRule(rules, { trigger, tags: added, kind: person?.kind, time: timeAt(zone), channel: thread.channel ?? '', body, subject: thread.subject, category: thread.category, language: person?.language, hasMember: Boolean(thread.member_id), careManagerId: person?.careManagerId, officeOpen: await officeOpenAt(agencyId, thread.queue_id) });
  if (rule) await act(agencyId, thread, rule, person, thread.channel ?? '', `${trigger}:${now().getTime()}`);
}

/** Every message that arrives. */
export async function everyMessageRules(agencyId: string, thread: ThreadRow, facts: { channel: string; body: string; from: string | null; person: Person | null; messageId: string }): Promise<void> {
  const rules = await assignRules(agencyId); if (!rules.some((r) => r.when.trigger === 'every')) return;
  const rule = matchAssignRule(rules, { trigger: 'every', tags: thread.tags ?? [], kind: facts.person?.kind, time: timeAt(await zoneOf(agencyId)), channel: facts.channel, body: facts.body, from: facts.from, subject: thread.subject, category: thread.category, language: facts.person?.language, hasMember: Boolean(thread.member_id), careManagerId: facts.person?.careManagerId, officeOpen: await officeOpenAt(agencyId, thread.queue_id) });
  if (!rule) return;
  await act(agencyId, thread, rule, facts.person, facts.channel, facts.messageId);
}

async function act(agencyId: string, thread: ThreadRow, rule: AssignRule, person: Person | null, channel: string, key: string) {
  const then = rule.then;
  const assigneeId = then.assign === 'care_manager' ? person?.careManagerId ?? null : then.assign === 'user' ? then.userId ?? null : null;
  if (assigneeId || (then.assign === 'queue' && then.queueId)) await assignThread(agencyId, thread, { ...(assigneeId ? { assigneeId } : {}), ...(then.assign === 'queue' ? { queueId: then.queueId } : {}) }, null, `rule: ${rule.name}`);
  await applyRule(agencyId, thread, rule, { channel, person }, key);
  if (then.replyMinutes) await setReplyTarget(agencyId, thread.id, then.replyMinutes);
  await query(`update msg_rule set matched_count = matched_count + 1, last_matched_at = $2 where id = $1`, [rule.id, now()]);
}

/** From housekeeping: conversations that wait, once for each rule and each time of waiting. */
export async function unansweredRules(agencyId: string): Promise<void> {
  const rules = (await assignRules(agencyId)).filter((r) => r.active && r.when.trigger === 'unanswered'); if (!rules.length) return;
  const at = now();
  const waiting = await query<ThreadRow & { done: string | null; waiting_key: string }>(`select *, custom->>'rule_waited' as done, waiting_since::text as waiting_key from o_conversation where agency_id = $1 and waiting_since is not null and status <> 'closed' and deleted_at is null and spam_at is null and trashed_at is null and merged_into_id is null order by waiting_since limit 500`, [agencyId]);
  const { loadPerson } = await import('./people.js');
  for (const thread of waiting) {
    const [p] = await query<{ ref_object: string | null; ref_id: string | null }>(`select ref_object, ref_id from msg_participant where thread_id = $1 and kind <> 'staff' order by is_primary desc limit 1`, [thread.id]);
    const person = p?.ref_object && p.ref_id ? await loadPerson(agencyId, p.ref_object, p.ref_id) : null;
    const [last] = await query<{ body: string; from_address: string | null }>(`select body, from_address from msg_message where thread_id = $1 and direction = 'in' order by created_at desc limit 1`, [thread.id]);
    const rule = matchAssignRule(rules, { trigger: 'unanswered', tags: thread.tags ?? [], kind: person?.kind, time: timeAt(await zoneOf(agencyId)), waited: (at.getTime() - new Date(thread.waiting_since!).getTime()) / 60_000, channel: thread.channel ?? '', body: last?.body ?? '', from: last?.from_address ?? null, subject: thread.subject, category: thread.category, language: person?.language, hasMember: Boolean(thread.member_id), careManagerId: person?.careManagerId, officeOpen: await officeOpenAt(agencyId, thread.queue_id) });
    if (!rule || thread.done === `${rule.id}:${thread.waiting_key}`) continue;
    await query(`update o_conversation set custom = coalesce(custom, '{}'::jsonb) || jsonb_build_object('rule_waited', $2::text) where id = $1`, [thread.id, `${rule.id}:${thread.waiting_key}`]);
    await act(agencyId, thread, rule, person, thread.channel ?? '', thread.waiting_key).catch(logFailure('Rule for a held message'));
  }
}

/** An urgent message with no answer by the end of that day: one task to call (COMM-144). */
// Tagged conversations too: a check never stays silent because something was hidden, and the task says nothing about what.
export const urgentFollowUps = (): Promise<void> => openTags('messages', followUps);
async function followUps(): Promise<void> {
  const rows = await query<{ agency_id: string; id: string; thread_id: string; author_user_id: string }>(
    `select m.agency_id, m.id, m.thread_id, m.author_user_id from msg_message m join agency a on a.id = m.agency_id join o_conversation t on t.id = m.thread_id
      where m.urgent_reason is not null and m.direction = 'out' and m.status in ('sent','delivered') and m.author_user_id is not null and m.created_at > $1::timestamptz - interval '7 days'
        and (m.created_at at time zone a.timezone)::date < ($1::timestamptz at time zone a.timezone)::date and m.meta->>'call_task_id' is null and (t.last_inbound_at is null or t.last_inbound_at < m.created_at) limit 100`, [now()]);
  if (!rows.length) return;
  const { ctxForUser } = await import('../reports/store.js'); const { inAgency } = await import('../../db/scope.js'); const { callAboutMessage } = await import('./service.js');
  for (const r of rows) await inAgency(r.agency_id, async () => {
    const ctx = await ctxForUser(r.agency_id, r.author_user_id); if (ctx) await callAboutMessage({ ...ctx, from: 'SupportSync automation' }, r.id, 'No answer to an urgent message the same day', true);
  }).catch(logFailure('Call task for an urgent message'));
}
