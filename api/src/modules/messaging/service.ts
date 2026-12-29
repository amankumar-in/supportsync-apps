// Conversations: one thread of messages with a person across secure messages, texts, email and
// internal notes; the shared inbox around them (assignment, status, snooze, tags, response targets);
// and the path every outgoing message takes through the sending rules.
import { withinClause } from '../../platform/within.js';
import { heldKeys } from '../../platform/by-role.js';
import { an } from '../../lib/words.js';
import { reachOf } from '../../platform/staff-roles.js';
import { apiBaseUrl, publicBaseUrl } from '../scheduling/access.js';
import { readsAlarms } from '../../platform/alarm.js';
import { CRISIS, crisisThreadsSql, markOfDetails } from '../crisis/rule.js';
import { detailsAllowed } from './text-details.js';
import { addressLine, contactOf } from '../setup/brand.js';
import { memberContentSql } from './member-content.js';
import { auditPrivate } from './private-mail.js';
import { keepSecureEmail, newSecureEmail, type SecureInput } from './secure-email.js';
import { emailHtml } from './email-html.js';
import { cleanDoc, docHtml, docText, isFormatted, textDoc, withPictures, type RichDoc } from './rich-text.js';
import { aboutMember, answerSubject, copyProblems, baseSubject, findCopies, othersOn, type Copy, type CopyInput } from './email.js';
import { EMAIL_FILES_LIMIT, filesById } from './files.js';
import { agreementFacts, agreementsOf } from './agreements.js';
import { discreetBecause, discreetWords, noName } from './discreet.js';
import { callFacts, memberName, phoneWords, tellInstead } from './call-instead.js';
import { taskLines, type Line } from '../../platform/task-lines.js';
import { createTask } from '../clinical/common.js';
import { turnedOff } from './notices.js';
import { helperMay, WHY } from '../portal/visibility.js';
import { caseIsClosed, partOf, SEND_USES, type SendUse, type SendUseRule } from './uses.js';
import { dayIn, refusePastDue } from '../../lib/agency-date.js';
import { createHmac } from 'node:crypto';
import { query, transaction } from '../../db/client.js';
import { openAlso, openTags } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden, notFound, ifRefused, ifMissing, logFailure } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, objectFor, updateRecord } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { adapterFor } from './adapters.js';
import { channelOf } from './channel.js';
import { notify, notifyMany } from './notify.js';
import { addressOf, addressState, kindOf, loadPerson, MERGE_FIELDS, mergeData, normalizeAddress, peopleOnAddress, type Person, PERSON_OBJECTS, recentCount } from './people.js';
import { agreementProblem, formatClock, langOf, quietHours, restsOnNumber, validTimeZone, TOPICS, topicOf, type Topic, type MergeData,
  type AssignRule, businessDaysAfter, type Channel, classifyInbound, composeOutside, evaluateSend, reasonsOf, firstResponseDue, helpReply, isAway, matchAssignRule, mentionIds, pickVariant, plainMentions,
  type NoticeEvent, type Purpose, renderTemplate, type SendDecision, slaState, startConfirmation, stopConfirmation, type TemplateVariant,
} from './rules.js';
import { loadAgency, messagingSettings, type MessagingSettings, userSetting } from './settings.js';
import { askSafeContactFor, safeContactProblem } from '../programs/safe-contact.js';
import { afterHours, officeOf } from './after-hours.js';
import { IN_INBOX, isBlocked, moveFolder } from './folders.js';
import { addOpenMinutes } from './hours.js';
import { numberFor } from './numbers.js';
import { reachesOutside } from '../platform-console/outside.js';
import './tables.js';
import { calledNameSql } from '../../platform/member-name.js';
import { anyLimit, limitWords } from '../compliance/limits.js';

const T = 'o_conversation';

export interface ThreadRow {
  id: string; agency_id: string; subject: string; status: 'open' | 'pending' | 'closed'; priority: string | null; category: string | null; channel: string | null;
  assignee_id: string | null; queue_id: string | null; tags: string[] | null; member_id: string | null; linked_object: string | null; linked_id: string | null; linked_name: string | null;
  external_address: string | null; sensitive: boolean | null; replies_off: boolean | null; snoozed_until: Date | null; last_message_at: Date | null; last_inbound_at: Date | null; last_preview: string | null;
  episode_id: string | null; forced_level: string | null;
  waiting_since: Date | null; first_response_due_at: Date | null; first_responded_at: Date | null; closed_at: Date | null; escalated_at: Date | null; spam_at: Date | null; trashed_at: Date | null; merged_into_id: string | null; message_count: number | null;
  created_at: Date; created_by: string | null; custom: Record<string, unknown>;
}
export interface ParticipantRow {
  id: string; thread_id: string; kind: string; user_id: string | null; ref_object: string | null; ref_id: string | null; name: string; phone: string | null; email: string | null;
  about_member_id: string | null; is_primary: boolean; follower: boolean; last_read_at: Date | null; mentioned_at: Date | null;
}
export interface MessageRow {
  id: string; thread_id: string; direction: 'in' | 'out' | 'internal'; channel: string; author_kind: string; author_user_id: string | null; author_name: string | null; on_behalf_of: string | null;
  recipient_participant_id: string | null; to_address: string | null; from_address: string | null; cc: Copy[]; bcc: Copy[]; doc: RichDoc | null; quoted: RichDoc | null; subject: string | null; body: string; outside_body: string | null; status: string; purpose: string | null;
  urgent_reason: string | null; reasons: string[]; outbox_id: string | null; template_id: string | null; attachments: Array<{ id: string; name: string; mime?: string; size?: number }>; mentions: string[];
  meta: Record<string, unknown>; scheduled_at: Date | null; sent_at: Date | null; delivered_at: Date | null; read_at: Date | null; words_only: boolean; staff_opened_at: Date | null; created_at: Date;
}

const preview = (text: string) => plainMentions(text).replace(/\s+/g, ' ').trim().slice(0, 140);

// ---------- Who may see which conversation ----------

/** The roles that count for what a team inbox says about roles: with several, the widest one, among those that open conversations at all. An inbox that says nothing about a role is open to it. */
export function inboxRoles(ctx: Ctx): string[] { const open = (ctx.role.held ?? []).filter((r) => r.permissions?.includes('conversation.view')).map((r) => r.key); return open.length ? open : heldKeys(ctx); }

/** SQL condition (alias t) for the conversations this person may see. Adds its values to `params`. */
export function visibleSql(ctx: Ctx, params: unknown[]): string {
  const kept = memberContentSql(ctx, (value) => { params.push(value); return `$${params.length}`; });
  // What the team inbox says about this person's role (COMM-276). "None" shuts the inbox to the role, also for those who otherwise see every conversation.
  params.push(inboxRoles(ctx), ctx.user.id); const roles = `$${params.length - 1}::text[]`; const who = `$${params.length}::text`;
  const open = `not exists (select 1 from o_message_queue nq where nq.id = t.queue_id and not exists (select 1 from unnest(${roles}) k where nq.role_access ->> k is distinct from 'none') and not coalesce(nq.member_ids ? ${who}, false) and t.assignee_id is distinct from ${who} and not exists (select 1 from msg_participant np where np.thread_id = t.id and np.user_id = ${who}))`;
  if (reachOf(ctx, 'conversation') === 'all' && ctx.can('member.view')) return kept ? `${kept} and ${open}` : open;
  params.push(ctx.user.id);
  const me = `$${params.length}`;
  // A role without members sees partners' conversations and its own, never a member's.
  if (reachOf(ctx, 'conversation') === 'all') return `${kept ? `${kept} and ` : ''}${open} and (t.member_id is null or t.assignee_id = ${me} or t.created_by = ${me} or exists (select 1 from msg_participant vp where vp.thread_id = t.id and vp.user_id = ${me}))`;
  const mine = `(t.assignee_id = ${me} or t.created_by = ${me} or (t.assignee_id is null and t.queue_id is null)
    or exists (select 1 from msg_participant vp where vp.thread_id = t.id and vp.user_id = ${me})
    or exists (select 1 from o_message_queue vq where vq.id = t.queue_id and (vq.member_ids ? ${me} or exists (select 1 from unnest(${roles}) k where vq.role_access ->> k in ('view', 'reply', 'manage')))))`;
  if (reachOf(ctx, 'conversation') === 'team' && ctx.membership.team_id) {
    params.push(ctx.membership.team_id);
    return `${kept ? `${kept} and ` : ''}${open} and (${mine} or t.assignee_id in (select user_id from membership where agency_id = t.agency_id and team_id = $${params.length}))`;
  }
  // Held to some programs and sites: beside their own, the conversations about members there.
  if (reachOf(ctx, 'conversation') === 'within' && ctx.within && ctx.can('member.view')) return `${kept ? `${kept} and ` : ''}${open} and (${mine} or (t.member_id is not null and ${withinClause(getObject('conversation')!, 't', ctx.within, ctx.agency.id, (v) => `$${params.push(v)}`)}))`;
  return `${kept ? `${kept} and ` : ''}${open} and ${mine}`;
}

export async function threadFor(ctx: Ctx, id: string, action: 'view' | 'edit' = 'view'): Promise<ThreadRow> {
  if (!ctx.can(`conversation.${action}`)) throw forbidden(action === 'view' ? 'Your role cannot open conversations.' : 'Your role cannot change conversations.');
  const params: unknown[] = [ctx.agency.id, id];
  const rows = await query<ThreadRow>(`select t.* from ${T} t where t.agency_id = $1 and t.id = $2 and t.deleted_at is null and ${visibleSql(ctx, params)}`, params);
  if (!rows[0]) throw notFound('Conversation');
  const own = (rows[0] as ThreadRow & { private_to?: string | null }).private_to;
  if (action === 'edit' && own && own !== ctx.user.id && rows[0].assignee_id !== ctx.user.id && !(await query(`select 1 from msg_participant where thread_id = $1 and user_id = $2`, [id, ctx.user.id])).length) throw forbidden('You can read this private inbox but not work in it.');
  if (action === 'edit' && rows[0].queue_id && rows[0].assignee_id !== ctx.user.id) {
    const [only] = await query(`select 1 from o_message_queue where id = $1 and exists (select 1 from unnest($2::text[]) k where role_access ->> k = 'view') and not exists (select 1 from unnest($2::text[]) k where coalesce(role_access ->> k, 'reply') in ('reply', 'manage')) and not coalesce(member_ids ? $3, false)`, [rows[0].queue_id, inboxRoles(ctx), ctx.user.id]);
    if (only) throw forbidden('Your role can read this team inbox but not reply in it.');
  }
  return rows[0];
}

const NO_RECORD = 'This person cannot open this member\u2019s record.';

/** Whether a colleague may be brought into a conversation: they open conversations, and the member it is about. */
export async function mayJoin(agencyId: string, userId: string, memberId: string | null): Promise<boolean> {
  const { ctxForUser } = await import('../reports/store.js');
  const them = await ctxForUser(agencyId, userId);
  if (!them?.can('conversation.view')) return false;
  if (!memberId) return true;
  return Boolean(await getRecord(them, 'member', memberId, { audit: false }).catch(ifMissing(null)));
}

/** Everybody who may be brought into a conversation about this member, for a list to choose from. */
export async function whoMayJoin(ctx: Ctx, memberId: string | null): Promise<string[]> {
  const people = (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id])).map((r) => r.user_id); const may: string[] = [];
  for (let i = 0; i < people.length; i += 8) may.push(...(await Promise.all(people.slice(i, i + 8).map(async (id) => ((await mayJoin(ctx.agency.id, id, memberId)) ? id : null)))).filter((id): id is string => id !== null));
  return may;
}

export async function assertMayJoin(agencyId: string, userId: string, memberId: string | null): Promise<void> {
  if (!(await mayJoin(agencyId, userId, memberId))) throw badRequest(NO_RECORD);
}

/** A team inbox with named people is theirs; someone who sees every record may move to and from any of them. */
async function assertInboxes(ctx: Ctx, ids: Array<string | null>): Promise<void> {
  if (reachOf(ctx, 'conversation') === 'all') return;
  const closed = await query<{ name: string }>(`select name from o_message_queue where agency_id = $1 and id = any($2::uuid[]) and jsonb_array_length(coalesce(member_ids, '[]'::jsonb)) > 0 and not member_ids ? $3`, [ctx.agency.id, ids.filter(Boolean), ctx.user.id]);
  if (closed[0]) throw forbidden(`You are not in the team inbox ${closed[0].name}. Ask someone in it to move the conversation.`);
}

// ---------- First-time content for an agency ----------

export const STARTER_TEMPLATES: Array<{ name: string; channel: string; purpose: Purpose; folder: string; shortcut: string; subject?: string; body: string; es?: string; approved: boolean }> = [
  { name: 'Please call us', channel: 'sms', purpose: 'operational', folder: 'follow_up', shortcut: 'call', approved: true, body: 'Hi {{person.preferred_name|there}}, please call us at {{agency.phone}} when you have a moment.', es: 'Hola {{person.preferred_name|}}, por favor llámenos al {{agency.phone}} cuando pueda.' },
  { name: 'We tried to reach you', channel: 'sms', purpose: 'operational', folder: 'outreach', shortcut: 'tried', approved: true, body: 'Hi {{person.preferred_name|there}}, we tried to reach you today. Call us at {{agency.phone}}.', es: 'Hola {{person.preferred_name|}}, hoy intentamos comunicarnos con usted. Llámenos al {{agency.phone}}.' },
  { name: 'New secure message', channel: 'sms', purpose: 'secure_prompt', folder: 'general', shortcut: 'secure', approved: true, body: 'You have a new secure message {{link.secure}}', es: 'Tiene un nuevo mensaje seguro {{link.secure}}' },
  { name: 'Something to review', channel: 'sms', purpose: 'action_prompt', folder: 'documents', shortcut: 'review', approved: true, body: 'You have 1 item to review {{link.secure}}', es: 'Tiene 1 cosa por revisar {{link.secure}}' },
  { name: 'Thanks, we got it', channel: 'secure', purpose: 'operational', folder: 'general', shortcut: 'thanks', approved: false, body: 'Thank you, {{person.preferred_name|}}. We received your message and {{me.first_name}} will get back to you.', es: 'Gracias, {{person.preferred_name|}}. Recibimos su mensaje y {{me.first_name}} le responderá.' },
  { name: 'Partner follow-up', channel: 'email', purpose: 'operational', folder: 'partners', shortcut: 'partner', approved: true, subject: 'Following up from {{agency.name}}', body: 'Hello {{person.first_name|}},\n\nThank you for speaking with us. Please reply to this email or call {{agency.phone}} if we can help with anything.\n\n{{me.name}}\n{{me.title}}', es: 'Hola {{person.first_name|}},\n\nGracias por hablar con nosotros. Responda a este correo o llame al {{agency.phone}} si podemos ayudarle en algo.\n\n{{me.name}}\n{{me.title}}' },
  { name: 'Please call us (private matter)', channel: 'sms', purpose: 'sensitive', folder: 'general', shortcut: 'private', approved: true, body: 'Please call us at {{agency.phone}}.', es: 'Por favor llámenos al {{agency.phone}}.' },
];

/** Gives a new agency a general team inbox, starter templates and one assignment rule, once. */
export async function ensureDefaults(agencyId: string, userId: string | null): Promise<void> {
  const at = now();
  const queues = await query(`select 1 from o_message_queue where agency_id = $1 limit 1`, [agencyId]);
  if (!queues.length) {
    await query(`insert into o_message_queue (agency_id, name, description, member_ids, assignment_method, is_default, active, created_at, updated_at, created_by) values ($1,'General inbox','Messages that are not for one person.', '[]'::jsonb, 'manual', true, true, $2, $2, $3)`, [agencyId, at, userId]);
  }
  const templates = await query(`select 1 from o_message_template where agency_id = $1 limit 1`, [agencyId]);
  if (!templates.length) {
    for (const t of STARTER_TEMPLATES) {
      const [row] = await query<{ id: string }>(
        `insert into o_message_template (agency_id, name, channel, purpose, language, folder, scope, shortcut, subject, body, approved, active, use_count, created_at, updated_at, created_by, owner_id)
         values ($1,$2,$3,$4,'english',$5,'team',$6,$7,$8,$9,true,0,$10,$10,$11,$11) returning id`, [agencyId, t.name, t.channel, t.purpose, t.folder, t.shortcut, t.subject ?? null, t.body, t.approved, at, userId]);
      // Spanish versions are drafts for the agency's own translator to check; they start unapproved.
      if (t.es && row) await query(
        `insert into o_message_template (agency_id, name, channel, purpose, language, variant_of_id, folder, scope, body, approved, active, use_count, created_at, updated_at, created_by, owner_id)
         values ($1,$2,$3,$4,'spanish',$5,$6,'team',$7,false,true,0,$8,$8,$9,$9)`, [agencyId, `${t.name} (Spanish, needs review)`, t.channel, t.purpose, row.id, t.folder, t.es, at, userId]);
    }
  }
  const rules = await query(`select 1 from msg_rule where agency_id = $1 limit 1`, [agencyId]);
  if (!rules.length) {
    await query(`insert into msg_rule (agency_id, name, position, active, "when", "then", created_by, created_at) values ($1,'Assign member messages to the care manager',1,true,$2,$3,$4,$5)`,
      [agencyId, JSON.stringify({ hasMember: true }), JSON.stringify({ assign: 'care_manager' }), userId, at]);
  }
}

// ---------- Listing ----------

export const VIEWS = ['mine', 'unassigned', 'team', 'all', 'waiting', 'closed', 'snoozed', 'mentions', 'shared', 'unmatched', 'escalated', 'sent', 'scheduled', 'failed', 'spam', 'trash'] as const;
export type View = (typeof VIEWS)[number];

function viewSql(view: View, me: string, nowParam: string, teamId: string | null, params: unknown[]): string {
  const awake = `(t.snoozed_until is null or t.snoozed_until <= ${nowParam})`;
  switch (view) {
    // Whoever got the urgent task of a possible crisis has the conversation in front of them too.
    case 'mine': return `t.status <> 'closed' and (t.assignee_id = ${me} and ${awake} or t.id in ${crisisThreadsSql()} and exists (select 1 from msg_participant cp where cp.thread_id = t.id and cp.user_id = ${me} and cp.follower))`;
    case 'unassigned': return `t.assignee_id is null and t.status <> 'closed' and ${awake}`;
    case 'team': {
      let team = 'false';
      if (teamId) { params.push(teamId); team = `t.assignee_id in (select user_id from membership where agency_id = t.agency_id and team_id = $${params.length})`; }
      return `t.status <> 'closed' and ${awake} and (${team} or exists (select 1 from o_message_queue q where q.id = t.queue_id and q.member_ids ? ${me}))`;
    }
    case 'waiting': return `t.status = 'pending' and ${awake}`;
    case 'closed': return `t.status = 'closed'`;
    case 'snoozed': return `t.snoozed_until > ${nowParam} and t.status <> 'closed'`;
    case 'mentions': return `exists (select 1 from msg_participant mp where mp.thread_id = t.id and mp.user_id = ${me} and mp.mentioned_at is not null)`;
    case 'shared': return `t.status <> 'closed' and t.assignee_id is distinct from ${me} and exists (select 1 from msg_participant mp where mp.thread_id = t.id and mp.user_id = ${me} and mp.follower)`;
    case 'unmatched': return `t.status <> 'closed' and not exists (select 1 from msg_participant mp where mp.thread_id = t.id and mp.kind not in ('staff', 'unknown')) and exists (select 1 from msg_participant mp where mp.thread_id = t.id and mp.kind = 'unknown')`;
    case 'escalated': return `t.escalated_at is not null and t.status <> 'closed'`;
    case 'sent': return `exists (select 1 from msg_message sm where sm.thread_id = t.id and sm.direction = 'out' and sm.author_user_id = ${me} and sm.deleted_at is null and sm.status in ('queued', 'sent', 'delivered', 'read'))`;
    // What was stopped before it left stands with its writer until something else was sent there, or somebody has the task to call.
    case 'failed': return `(exists (select 1 from msg_message sm where sm.thread_id = t.id and sm.direction = 'out' and sm.deleted_at is null and sm.status = 'failed')
      or exists (select 1 from msg_message sm where sm.thread_id = t.id and sm.direction = 'out' and sm.deleted_at is null and sm.status = 'blocked' and sm.author_user_id = ${me} and sm.meta ->> 'call_task_id' is null
        and not exists (select 1 from msg_message later where later.thread_id = t.id and later.direction = 'out' and later.deleted_at is null and later.channel <> 'event' and later.status not in ('blocked', 'failed', 'cancelled') and later.created_at > sm.created_at)))`;
    case 'scheduled': return `exists (select 1 from msg_message sm where sm.thread_id = t.id and sm.direction = 'out' and sm.deleted_at is null and sm.status = '${view}')`;
    default: return 'true';
  }
}
/** Spam and trash show only in their own view, by "in:spam" or "in:trash", and on the record a conversation is linked to. */
const folderSql = (view: View | undefined): string => (view === 'spam' ? 't.spam_at is not null and t.trashed_at is null' : view === 'trash' ? 't.trashed_at is not null' : IN_INBOX);

export interface ListInput {
  view?: View; q?: string; status?: string; assigneeId?: string | null; queueId?: string; tag?: string; channel?: string; priority?: string; category?: string;
  memberId?: string; linkedObject?: string; linkedId?: string; unread?: boolean; sort?: 'newest' | 'oldest' | 'due' | 'waiting'; page?: number; pageSize?: number;
}

/** Search words such as from:lopez is:unread tag:housing assignee:me channel:sms has:attachment before:2026-12-01 after:2026-11-01. */
export function parseSearch(q: string): { text: string; ops: Record<string, string[]> } {
  const ops: Record<string, string[]> = {};
  const rest: string[] = [];
  for (const token of q.match(/(?:[a-z]+:"[^"]*"|"[^"]*"|\S+)/gi) ?? []) {
    const m = /^(from|to|is|tag|label|assignee|channel|has|before|after|status|priority|in):(.+)$/i.exec(token);
    if (m) (ops[m[1]!.toLowerCase() === 'label' ? 'tag' : m[1]!.toLowerCase()] ??= []).push(m[2]!.replace(/^"|"$/g, ''));
    else rest.push(token.replace(/^"|"$/g, ''));
  }
  return { text: rest.join(' ').trim(), ops };
}

export async function listThreads(ctx: Ctx, input: ListInput) {
  if (!ctx.can('conversation.view')) throw forbidden('Your role cannot open conversations.');
  const at = now();
  const params: unknown[] = [ctx.agency.id, ctx.user.id, at];
  const p = (value: unknown) => { params.push(value); return `$${params.length}`; };
  // $3 (the current time) is named here so every variant of the query uses all three values.
  const where = ['t.agency_id = $1', 't.deleted_at is null', 't.merged_into_id is null', '$3::timestamptz is not null', visibleSql(ctx, params)];
  if (input.view && !input.memberId && !input.linkedId && !/\bin:(spam|trash)\b/i.test(input.q ?? '')) where.push(viewSql(input.view, '$2', '$3', ctx.membership.team_id, params));
  const search = parseSearch(input.q ?? ''); const folder = (search.ops.in ?? []).find((v) => /^(spam|trash)$/i.test(v))?.toLowerCase() as View | undefined;
  if (!input.memberId && !input.linkedId) where.push(folderSql(folder ?? input.view));
  const people = new Map((await query<{ user_id: string; name: string }>(`select m.user_id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [ctx.agency.id])).map((r) => [r.name.toLowerCase(), r.user_id]));
  for (const [key, values] of Object.entries(search.ops)) {
    for (const value of values) {
      const v = value.toLowerCase();
      if (key === 'is') {
        if (v === 'unread') input.unread = true;
        else if (v === 'open' || v === 'closed' || v === 'pending') where.push(`t.status = ${p(v)}`);
        else if (v === 'unassigned') where.push('t.assignee_id is null');
        else if (v === 'snoozed') where.push('t.snoozed_until > $3');
        else if (v === 'urgent') where.push(`t.priority = 'urgent'`);
      } else if (key === 'status') where.push(`t.status = ${p(v === 'waiting' ? 'pending' : v)}`);
      else if (key === 'priority') where.push(`t.priority = ${p(v)}`);
      else if (key === 'tag') where.push(`exists (select 1 from unnest(coalesce(t.tags, '{}')) tg where lower(tg) = ${p(v)})`);
      else if (key === 'in' && (v === 'spam' || v === 'trash')) continue;
      else if (key === 'channel' || key === 'in') where.push(`exists (select 1 from msg_message sm where sm.thread_id = t.id and sm.channel = ${p(v === 'text' ? 'sms' : v)})`);
      else if (key === 'assignee') {
        const id = v === 'me' ? ctx.user.id : [...people.entries()].find(([name]) => name.includes(v))?.[1] ?? '-';
        where.push(`t.assignee_id = ${p(id)}`);
      } else if (key === 'from' || key === 'to') where.push(`exists (select 1 from msg_participant sp where sp.thread_id = t.id and (sp.name ilike ${p(`%${v}%`)} or sp.email ilike ${p(`%${v}%`)} or sp.phone like ${p(`%${v.replace(/\D/g, '') || '~'}%`)}))`);
      else if (key === 'has' && v.startsWith('attach')) where.push(`exists (select 1 from msg_message sm where sm.thread_id = t.id and jsonb_array_length(sm.attachments) > 0)`);
      else if ((key === 'before' || key === 'after') && /^\d{4}-\d{2}-\d{2}$/.test(v)) where.push(`t.last_message_at ${key === 'before' ? '<' : '>='} ${p(v)}::date`);
    }
  }
  if (search.text) {
    const like = p(`%${search.text.replace(/[%_\\]/g, '\\$&')}%`);
    const text = p(search.text);
    where.push(`(t.subject ilike ${like} or t.linked_name ilike ${like} or t.external_address ilike ${like}
      or exists (select 1 from msg_participant sp where sp.thread_id = t.id and sp.name ilike ${like})
      or exists (select 1 from msg_message sm where sm.thread_id = t.id and sm.deleted_at is null and to_tsvector('simple', coalesce(sm.subject, '') || ' ' || sm.body) @@ plainto_tsquery('simple', ${text})))`);
  }
  if (input.status) where.push(`t.status = ${p(input.status)}`);
  if (input.assigneeId !== undefined) where.push(input.assigneeId === null ? 't.assignee_id is null' : `t.assignee_id = ${p(input.assigneeId)}`);
  if (input.queueId) where.push(`t.queue_id = ${p(input.queueId)}`);
  if (input.tag) where.push(`${p(input.tag)} = any(coalesce(t.tags, '{}'))`);
  if (input.priority) where.push(`t.priority = ${p(input.priority)}`);
  if (input.category) where.push(`t.category = ${p(input.category)}`);
  if (input.channel) where.push(`t.channel = ${p(input.channel)}`);
  if (input.memberId) where.push(`(t.member_id = ${p(input.memberId)} or exists (select 1 from msg_thread_link l where l.thread_id = t.id and l.object = 'member' and l.record_id = ${p(input.memberId)}))`);
  if (input.linkedObject && input.linkedId) {
    where.push(`((t.linked_object = ${p(input.linkedObject)} and t.linked_id = ${p(input.linkedId)}) or exists (select 1 from msg_thread_link l where l.thread_id = t.id and l.object = ${p(input.linkedObject)} and l.record_id = ${p(input.linkedId)}::uuid)
      or exists (select 1 from msg_participant lp where lp.thread_id = t.id and lp.ref_object = ${p(input.linkedObject)} and lp.ref_id = ${p(input.linkedId)}::uuid))`);
  }
  const unreadExpr = `(greatest(coalesce(t.last_inbound_at, 'epoch'), coalesce(me.mentioned_at, 'epoch')) > coalesce(me.last_read_at, 'epoch') and t.last_inbound_at is not null or (me.mentioned_at is not null and me.mentioned_at > coalesce(me.last_read_at, 'epoch')))`;
  if (input.unread) where.push(unreadExpr);
  const page = Math.max(1, input.page ?? 1); const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 30));
  const order = input.sort === 'oldest' ? 't.last_message_at asc nulls last' : input.sort === 'due' ? 't.first_response_due_at asc nulls last, t.last_message_at desc' : input.sort === 'waiting' ? 't.waiting_since asc nulls last, t.last_message_at desc' : 't.last_message_at desc nulls last, t.created_at desc';
  // A possible crisis stands at the top, however the list is sorted, until somebody wrote down what was done.
  const crisis = `t.id in ${crisisThreadsSql()}`;
  const from = `${T} t left join lateral (select max(last_read_at) as last_read_at, max(mentioned_at) as mentioned_at from msg_participant mp where mp.thread_id = t.id and mp.user_id = $2) me on true`;
  const [rows, total] = await Promise.all([
    query<ThreadRow & { unread: boolean; crisis: string | null; words_only: boolean; assignee_name: string | null; queue_name: string | null; person_name: string | null; person_kind: string | null; member_name: string | null; has_attachments: boolean }>(
      `select t.*, ${unreadExpr} as unread, case when ${crisis} then (select coalesce(ck.description, '') from msg_thread_link cl join o_task ck on ck.id = cl.record_id where cl.thread_id = t.id and cl.object = 'task' and ck.source = '${CRISIS}' order by cl.created_at desc limit 1) end as crisis, au.name as assignee_name, q.name as queue_name, case when pp.kind = 'member' and mm.id is not null then ${calledNameSql('mm')} else pp.name end as person_name, pp.kind as person_kind, case when pp.kind = 'helper' or pp.kind is null then ${calledNameSql('mm')} end as member_name,
              exists (select 1 from msg_message wm where wm.thread_id = t.id and wm.words_only and wm.staff_opened_at is null) as words_only, exists (select 1 from msg_message am where am.thread_id = t.id and jsonb_array_length(am.attachments) > 0) as has_attachments
         from ${from} left join "user" au on au.id = t.assignee_id left join o_message_queue q on q.id = t.queue_id left join o_member mm on mm.id = t.member_id
         left join lateral (select name, kind from msg_participant x where x.thread_id = t.id and x.kind <> 'staff' order by x.is_primary desc, x.created_at asc limit 1) pp on true
        where ${where.join(' and ')} order by ${crisis} desc, ${order} limit ${pageSize} offset ${(page - 1) * pageSize}`, params),
    query<{ count: number }>(`select count(*)::int as count from ${from} where ${where.join(' and ')}`, params),
  ]);
  const knows = readsAlarms(ctx); for (const row of rows) if (row.crisis !== null) row.crisis = knows ? markOfDetails(row.crisis)?.mark ?? 'Possible crisis' : 'Urgent';
  return { threads: rows.map((row) => presentThread(row, at)), total: total[0]?.count ?? 0, page, pageSize };
}

export const BULK_LIMIT = 500;
/** The ids of every conversation that a view or search finds, for one action on all of them. */
export async function matchingIds(ctx: Ctx, input: ListInput): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; ; page += 1) {
    const r = await listThreads(ctx, { ...input, page, pageSize: 100 }); if (r.total > BULK_LIMIT) throw badRequest(`This matches ${r.total.toLocaleString('en-US')} conversations. One action can change up to ${BULK_LIMIT}. Narrow the search.`);
    ids.push(...r.threads.map((t) => t.id)); if (!r.threads.length || ids.length >= r.total) return ids;
  }
}

export function presentThread<R extends ThreadRow>(row: R, at: Date) {
  const sla = slaState({ waitingSince: row.waiting_since, dueAt: row.first_response_due_at, respondedAt: row.waiting_since ? null : row.first_responded_at, closed: row.status === 'closed' }, at);
  return { ...row, last_preview: row.sensitive ? null : row.last_preview, snoozed: Boolean(row.snoozed_until && new Date(row.snoozed_until) > at), sla: { state: sla.state, dueAt: sla.dueAt, minutesLeft: sla.minutesLeft } };
}

export type Counts = Record<View, number> & { unread: number; /** Unread conversations of each team inbox and tag. */ queues: Record<string, number>; tags: Record<string, number> };
export async function viewCounts(ctx: Ctx): Promise<Counts> {
  const params: unknown[] = [ctx.agency.id, ctx.user.id, now()];
  const visible = visibleSql(ctx, params);
  const filters = VIEWS.map((view) => `count(*) filter (where ${folderSql(view)} and ${viewSql(view, '$2', '$3', ctx.membership.team_id, params)})::int as "${view}"`).join(', ');
  const [row] = await query<Record<string, number>>(
    `select ${filters}, count(*) filter (where ${IN_INBOX} and ${viewSql('mine', '$2', '$3', null, params)} and t.last_inbound_at is not null and t.last_inbound_at > coalesce((select max(last_read_at) from msg_participant mp where mp.thread_id = t.id and mp.user_id = $2), 'epoch'))::int as unread
       from ${T} t where t.agency_id = $1 and t.deleted_at is null and t.merged_into_id is null and ${visible}`, params);
  const more: unknown[] = [ctx.agency.id, ctx.user.id]; const seen = visibleSql(ctx, more);
  const unread = await query<{ kind: 'queue' | 'tag'; key: string; n: number }>(
    `with u as (select t.queue_id, t.tags from ${T} t where t.agency_id = $1 and t.deleted_at is null and t.merged_into_id is null and ${IN_INBOX} and t.status <> 'closed' and ${seen}
       and t.last_inbound_at > coalesce((select max(last_read_at) from msg_participant mp where mp.thread_id = t.id and mp.user_id = $2), 'epoch'))
     select 'queue' as kind, queue_id::text as key, count(*)::int as n from u where queue_id is not null group by 2 union all select 'tag', x, count(*)::int from u, unnest(coalesce(tags, '{}')) x group by 2`, more);
  const of = (kind: string) => Object.fromEntries(unread.filter((r) => r.kind === kind).map((r) => [r.key, r.n]));
  return { ...(row as Record<View, number> & { unread: number }), queues: of('queue'), tags: of('tag') };
}

// ---------- Opening one conversation ----------

export async function participantsOf(threadId: string): Promise<ParticipantRow[]> {
  return query<ParticipantRow>(`select * from msg_participant where thread_id = $1 order by is_primary desc, created_at asc`, [threadId]);
}

const CONTENT_CHECKS = new Set(['wording', 'details', 'agency_name', 'length', 'audience']);

export interface ChannelFix { label: string; to: string; /** The permission the page behind the link asks for. */ may: string }
/** The page where the reason that closes a channel is put right. No link where nothing is to be changed: somebody who asked not to be contacted, or who died. */
function fixOf(channel: 'secure' | 'sms' | 'email', code: string | null, person: Person | null): ChannelFix | null {
  if (code === 'connection') return { label: 'Set up', to: '/setup/messaging', may: 'setup.integrations' };
  if (!code || !person?.id) return null;
  const at = `/o/${person.object}/${person.id}`; const edit = (label: string, field: string) => ({ label, to: `${at}?edit=1&field=${field}`, may: `${person.object}.edit` });
  if (code === 'address') return channel !== 'secure' ? edit(channel === 'sms' ? 'Add phone number' : 'Add email', channel === 'sms' ? 'phone' : 'email') : person.kind === 'member' ? { label: 'Invite to the member website', to: `${at}?tab=member-app`, may: 'member.edit' } : null;
  if (['permission', 'agreement', 'own_choice', 'opt_out', 'ownership'].includes(code)) return person.kind === 'member' ? { label: code === 'ownership' ? `Confirm ${channel === 'sms' ? 'the number' : 'the email'}` : 'Open Permissions', to: `${at}?tab=${person.kind === 'member' ? 'notes' : 'messages'}&msg=permissions`, may: 'member.view' } : code === 'permission' ? { label: 'Open record', to: at, may: `${person.object}.view` } : null;
  return code === 'helper_scope' ? { label: 'Open record', to: at, may: `${person.object}.view` } : null;
}

/** For each channel: can a message go to this person right now, and if not, why (in plain words). */
export async function channelOptions(agency: AgencyRow, thread: ThreadRow, participant: ParticipantRow | null) {
  const person = participant?.ref_object && participant.ref_id ? await loadPerson(agency.id, participant.ref_object, participant.ref_id) : null;
  const out: Array<{ channel: Channel; label: string; available: boolean; reasons: string[]; /** Where the first reason is put right. */ fix: ChannelFix | null; note: string | null; address: string | null; holdUntil: Date | null; simulated: boolean; /** Why words of the writer's own do not go this way, while an approved template would. */ ownWords: string | null }> = [];
  // Only what could ever reach this person is offered: the member website is for members and helpers, and an address typed by hand is a phone number or an email, not both.
  const fits = (channel: 'secure' | 'sms' | 'email') => (person ? channel !== 'secure' || ['member', 'helper', 'staff'].includes(person.kind) : !participant || Boolean(channel === 'sms' ? participant.phone : channel === 'email' && participant.email));
  for (const channel of (['secure', 'sms', 'email'] as const).filter(fits)) {
    const built = await decide(agency, { person, participant, channel, purpose: 'operational', body: 'Preview', fromApprovedTemplate: true, memberSafetyHoldSensitive: true });
    const failed = built.decision.checks.filter((c) => !c.passed && !CONTENT_CHECKS.has(c.code));
    const blocking = failed.filter((c) => c.effect === 'block').map((c) => c.message!).concat(built.connectionReason ? [built.connectionReason] : []);
    const hold = failed.find((c) => c.effect === 'hold');
    const status = channel === 'secure' ? null : await channelOf(agency.id, channel);
    out.push({
      channel, label: channel === 'secure' ? 'Secure message' : channel === 'sms' ? 'Text message' : 'Email', available: blocking.length === 0, reasons: blocking, fix: fixOf(channel, failed.find((c) => c.effect === 'block')?.code ?? (built.connectionReason ? 'connection' : null), person),
      note: hold?.message ?? (status && status.mode === 'simulator' ? status.message : null), address: built.address, holdUntil: hold ? built.decision.sendAt : null, simulated: status?.mode === 'simulator',
      // Said before anything is typed, not after Send.
      ownWords: blocking.length ? null : await ownWordsProblem(agency, thread, person, channel, built.address),
    });
  }
  out.push({ channel: 'note', label: 'Internal note', available: true, reasons: [], fix: null, note: 'Only staff see notes.', address: null, holdUntil: null, simulated: false, ownWords: null });
  return { options: out, person: person ? { object: person.object, id: person.id, name: person.name, language: person.language, safetyHold: person.safetyHold, memberId: person.memberId, memberName: person.memberName, kind: person.kind } : null };
}

export async function threadDetail(ctx: Ctx, id: string) {
  const thread = await threadFor(ctx, id); await auditPrivate(ctx, thread as ThreadRow & { private_to: string | null });
  const at = now();
  const [participants, messages, links, presence, queue] = await Promise.all([
    participantsOf(id),
    query<MessageRow>(`select * from msg_message where thread_id = $1 and deleted_at is null order by created_at asc limit 1000`, [id]),
    query<{ object: string; record_id: string; name: string | null; keeps_sensitive: boolean }>(`select object, record_id, name, keeps_sensitive from msg_thread_link where thread_id = $1 order by created_at`, [id]),
    query<{ user_id: string; user_name: string | null; state: string; at: Date }>(`select user_id, user_name, state, at from msg_presence where thread_id = $1 and user_id <> $2 and at > $3`, [id, ctx.user.id, new Date(at.getTime() - 30_000)]),
    thread.queue_id ? query<{ id: string; name: string; first_response_minutes: number | null }>(`select id, name, first_response_minutes from o_message_queue where id = $1`, [thread.queue_id]) : Promise.resolve([]),
  ]);
  if (!readsAlarms(ctx)) for (const m of messages) delete m.meta.danger;
  const primary = participants.find((p) => p.kind !== 'staff' && p.is_primary) ?? participants.find((p) => p.kind !== 'staff') ?? null;
  const channels = await channelOptions(ctx.agency, thread, primary);
  const lastEmail = messages.findLast((m) => m.channel === 'email' && m.direction === 'in');
  const others = lastEmail ? await othersOn(ctx.agency, lastEmail.cc, lastEmail.from_address) : [];
  const drafts = await query<{ id: string; user_id: string; user_name: string; shared: boolean; content: unknown; version: number; updated_at: Date }>(`select d.id, d.user_id, u.name as user_name, d.shared, d.content, d.version, d.updated_at from msg_draft d join "user" u on u.id = d.user_id where d.thread_id = $1 and (d.user_id = $2 or d.shared) order by d.updated_at desc`, [id, ctx.user.id]);
  const [about] = !primary && thread.member_id ? await query<{ name: string }>(`select ${calledNameSql('o_member')} as name from o_member where id = $1`, [thread.member_id]) : [];
  const helper = primary?.kind === 'helper' && primary.ref_id ? await loadPerson(ctx.agency.id, 'member_contact', primary.ref_id) : primary?.ref_object === 'care_team_member' && primary.ref_id ? await loadPerson(ctx.agency.id, 'care_team_member', primary.ref_id) : null;
  // The agency's own fields, as this person's role sees them.
  const own = (await objectFor(ctx, 'conversation')).fields.filter((f) => f.custom); const record = own.length ? await getRecord(ctx, 'conversation', id, { system: true, audit: false }) as Record<string, unknown> : {};
  return { custom: Object.fromEntries(own.map((f) => [f.key, record[f.key] ?? null])), care_warning: await careWarning(ctx, helper), about_member: about?.name ?? null, sensitive_because: links.some((l) => l.keeps_sensitive) ? KEPT_SENSITIVE : null, others, replySubject: answerSubject(messages.findLast((m) => m.channel === 'email' && m.subject && m.status !== 'cancelled')?.subject), drafts, thread: presentThread(thread, at), participants, messages, links, presence, /** Nobody has opened a message that AI did not read for danger. */ words_only: messages.some((m) => m.words_only && !m.staff_opened_at), crisis: await (await import('../crisis/crisis.js')).openCrisis(ctx, { threadId: id }), queue: queue[0] ?? null, channels: channels.options, person: channels.person, primaryParticipantId: primary?.id ?? null };
}

export async function markRead(ctx: Ctx, threadId: string, read = true): Promise<void> {
  await threadFor(ctx, threadId);
  const at = now();
  if (read) await query(`update msg_message set staff_opened_at = $3 where thread_id = $1 and agency_id = $2 and direction = 'in' and staff_opened_at is null`, [threadId, ctx.agency.id, at]);
  const existing = await query<{ id: string }>(`select id from msg_participant where thread_id = $1 and user_id = $2 limit 1`, [threadId, ctx.user.id]);
  if (existing[0]) await query(`update msg_participant set last_read_at = $2, mentioned_at = case when $3 then null else mentioned_at end where thread_id = $1 and user_id = $4`, [threadId, read ? at : null, false, ctx.user.id]);
  else await query(`insert into msg_participant (agency_id, thread_id, kind, user_id, name, follower, last_read_at, created_at) values ($1,$2,'staff',$3,$4,false,$5,$6)`, [ctx.agency.id, threadId, ctx.user.id, ctx.user.name, read ? at : null, at]);
}

export async function setPresence(ctx: Ctx, threadId: string, state: 'viewing' | 'replying' | 'left'): Promise<void> {
  if (state === 'left') { await query(`delete from msg_presence where thread_id = $1 and user_id = $2`, [threadId, ctx.user.id]); return; }
  await query(`insert into msg_presence (agency_id, thread_id, user_id, user_name, state, at) values ($1,$2,$3,$4,$5,$6) on conflict (thread_id, user_id) do update set state = excluded.state, at = excluded.at, user_name = excluded.user_name`,
    [ctx.agency.id, threadId, ctx.user.id, ctx.user.name, state, now()]);
}

// ---------- Events and counters ----------

export async function addEvent(agencyId: string, threadId: string, text: string, actor: { id: string | null; name: string } | null, q: typeof query = query): Promise<void> {
  await q(`insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_user_id, author_name, body, status, created_at) values ($1,$2,'internal','event',$3,$4,$5,$6,'sent',$7)`,
    [agencyId, threadId, actor?.id ? 'staff' : 'system', actor?.id ?? null, actor?.name ?? 'SupportSync', text, now()]);
}

export async function touchThread(threadId: string, m: { direction: 'in' | 'out' | 'internal'; channel: string; body: string; at: Date; counts?: boolean }, q: typeof query = query): Promise<void> {
  if (m.direction === 'internal') {
    const onlyNotes = `coalesce(channel, 'note') = 'note'`;
    await q(`update ${T} set updated_at = $2, message_count = coalesce(message_count, 0) + 1, last_message_at = case when ${onlyNotes} then $2 else last_message_at end, last_preview = case when ${onlyNotes} then $3 else last_preview end, channel = case when ${onlyNotes} then 'note' else channel end where id = $1`, [threadId, m.at, preview(m.body)]);
    return;
  }
  await q(`update ${T} set last_message_at = $2, last_preview = $3, channel = $4, message_count = coalesce(message_count, 0) + 1, updated_at = $2 where id = $1`, [threadId, m.at, preview(m.body), m.channel]);
}

const personName = async (agencyId: string, userId: string | null | undefined) => (userId ? (await query<{ name: string }>(`select u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id = $2`, [agencyId, userId]))[0]?.name ?? null : null);

// ---------- Assignment ----------

async function pickFromQueue(agencyId: string, queueId: string, memberId: string | null = null): Promise<string | null> {
  const [queue] = await query<{ member_ids: string[] | null; assignment_method: string | null; rr_last_user_id: string | null; max_open_per_person: number | null }>(`select member_ids, assignment_method, rr_last_user_id, max_open_per_person from o_message_queue where agency_id = $1 and id = $2`, [agencyId, queueId]);
  const members = Array.isArray(queue?.member_ids) ? queue.member_ids : [];
  if (!queue || !members.length || !queue.assignment_method || queue.assignment_method === 'manual') return null;
  const at = now();
  const load = new Map((await query<{ assignee_id: string; open: number }>(`select assignee_id, count(*)::int as open from ${T} where agency_id = $1 and assignee_id = any($2::text[]) and status <> 'closed' and deleted_at is null group by 1`, [agencyId, members])).map((r) => [r.assignee_id, r.open]));
  const active = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and user_id = any($2::text[]) and status = 'active'`, [agencyId, members])).map((r) => r.user_id));
  const available: string[] = [];
  for (const id of members) {
    if (!active.has(id) || (memberId && !(await mayJoin(agencyId, id, memberId)))) continue;
    if (queue.max_open_per_person && (load.get(id) ?? 0) >= Number(queue.max_open_per_person)) continue;
    if (isAway((await userSetting(agencyId, id)).out_of_office, at)) continue;
    available.push(id);
  }
  if (!available.length) return null;
  if (queue.assignment_method === 'least_busy') return [...available].sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0))[0]!;
  const last = queue.rr_last_user_id ? members.indexOf(queue.rr_last_user_id) : -1;
  const next = [...members.slice(last + 1), ...members.slice(0, last + 1)].find((id) => available.includes(id)) ?? available[0]!;
  await query(`update o_message_queue set rr_last_user_id = $2 where id = $1`, [queueId, next]);
  return next;
}

/** Applies an assignment, sending work for someone who is away to their cover person or back to the team inbox. */
export async function assignThread(agencyId: string, thread: Pick<ThreadRow, 'id' | 'subject' | 'assignee_id' | 'queue_id'> & { member_id?: string | null }, to: { assigneeId?: string | null; queueId?: string | null }, actor: { id: string | null; name: string } | null, why?: string): Promise<{ assigneeId: string | null; queueId: string | null }> {
  let assigneeId = to.assigneeId === undefined ? thread.assignee_id : to.assigneeId;
  let queueId = to.queueId === undefined ? thread.queue_id : to.queueId;
  const at = now();
  let awayNote: string | null = null;
  if (assigneeId && assigneeId !== actor?.id) {
    const setting = await userSetting(agencyId, assigneeId);
    if (isAway(setting.out_of_office, at)) {
      const awayName = await personName(agencyId, assigneeId);
      const cover = setting.out_of_office.coverUserId ?? null;
      if (cover && cover !== assigneeId && !isAway((await userSetting(agencyId, cover)).out_of_office, at)) { awayNote = `${awayName ?? 'The assignee'} is away, so this went to their backup.`; assigneeId = cover; }
      else { awayNote = `${awayName ?? 'The assignee'} is away, so this went back to the team inbox.`; assigneeId = null; queueId = setting.out_of_office.coverQueueId ?? queueId; }
      // What the person wrote for colleagues goes with the line that says they are away (COMM-055).
      if (awayNote && setting.out_of_office.note) awayNote = `${awayNote} Their note: ${setting.out_of_office.note}`;
    }
  }
  if (!assigneeId && queueId && to.assigneeId === undefined) assigneeId = await pickFromQueue(agencyId, queueId, thread.member_id ?? null);
  if (assigneeId === thread.assignee_id && queueId === thread.queue_id) return { assigneeId, queueId };
  // In a team inbox it is the team's, no longer private to the person whose mailbox it came to.
  await query(`update ${T} set assignee_id = $2, private_to = case when $3::uuid is null then private_to end, queue_id = $3, owner_id = $2, updated_at = $4 where id = $1`, [thread.id, assigneeId, queueId, at]);
  const name = await personName(agencyId, assigneeId);
  const previous = thread.assignee_id ? await personName(agencyId, thread.assignee_id) : null;
  const queueName = queueId && queueId !== thread.queue_id ? (await query<{ name: string }>(`select name from o_message_queue where id = $1`, [queueId]))[0]?.name : null;
  const text = assigneeId !== thread.assignee_id
    ? (assigneeId ? `${actor?.name ?? 'A rule'} assigned this ${previous ? `from ${previous} ` : ''}to ${assigneeId === actor?.id ? 'themself' : name ?? 'someone'}` : `${actor?.name ?? 'A rule'} removed ${previous ?? 'the assignee'} as assignee`) + (queueName ? ` and moved it to ${queueName}` : '')
    : `${actor?.name ?? 'A rule'} moved this to ${queueName ?? 'no team inbox'}`;
  await addEvent(agencyId, thread.id, `${text}.${awayNote ? ` ${awayNote}` : ''}${why ? ` (${why})` : ''}`, actor);
  if (assigneeId && assigneeId !== thread.assignee_id && assigneeId !== actor?.id) {
    await notify(agencyId, assigneeId, { event: 'message.assigned', kind: 'message', title: 'A conversation was assigned to you', body: actor ? `Assigned by ${actor.name}` : 'Assigned by a rule', link: `/inbox?c=${thread.id}` });
  }
  return { assigneeId, queueId };
}

export async function assignRules(agencyId: string): Promise<AssignRule[]> {
  return query<AssignRule>(`select id, name, active, position, "when", "then" from msg_rule where agency_id = $1 order by position, created_at`, [agencyId]);
}

/** Ordinary email is not encrypted: our own words or files go by it only after the person heard that and still wanted it. */
async function heardAboutEmail(agencyId: string, person: Person, address: string): Promise<boolean> {
  return (await query(`select 1 from msg_agreement where agency_id = $1 and person_object = $2 and person_id = $3 and channel = 'email' and address = $4 and ended_at is null and how in ('told', 'paper', 'consent_form') limit 1`, [agencyId, person.object, person.id, address])).length > 0;
}
const emailWordsProblem = (person: Person) => `Ordinary email is not encrypted. Before ${person.firstName} gets your own words or files by it, tell them that and record that they still want it, on their Messages tab under Permissions. Or send a secure email or a secure message.`;
const SENSITIVE_TEXT = 'A text with your own words is not sent from a sensitive conversation. Call, or send a secure message.';
const sensitiveThread = (thread: ThreadRow | null) => Boolean(thread?.sensitive || (thread as { sensitive_tags?: string[] | null } | null)?.sensitive_tags?.length);

async function ownWordsProblem(agency: AgencyRow, thread: ThreadRow | null, person: Person | null, channel: 'secure' | 'sms' | 'email', address: string | null): Promise<string | null> {
  if (!person || (person.kind !== 'member' && person.kind !== 'helper')) return null;
  if (channel === 'sms' && messagingSettings(agency).freeTextSms) return sensitiveThread(thread) ? SENSITIVE_TEXT : (await typedTextProblem(agency, person))[0] ?? null;
  if (channel === 'email' && address && !await heardAboutEmail(agency.id, person, address)) return emailWordsProblem(person);
  return null;
}

async function typedTextProblem(agency: AgencyRow, person: Person): Promise<string[]> {
  if (person.kind === 'member') return (await detailsAllowed(agency, person.id)) ? [] : [`Before a text in your own words, ${person.firstName} has to hear that texts are not encrypted and still want them. Record it on their Messages tab under Permissions, or use an approved template.`];
  const told = await query(`select 1 from msg_agreement where agency_id = $1 and person_object = 'member_contact' and person_id = $2 and channel = 'sms' and ended_at is null and how in ('told', 'paper', 'consent_form', 'website') limit 1`, [agency.id, person.id]);
  return told.length ? [] : [`Before a text in your own words, record that ${person.firstName} agreed to texts that are not encrypted.`];
}

/** Runs the agency's rules on a conversation that has no owner yet. */
export async function autoAssign(agencyId: string, thread: ThreadRow, facts: { channel: string; body: string; language?: string | null; careManagerId?: string | null; from?: string | null; person?: Person | null }): Promise<void> {
  const run = await import('./rules-run.js');
  const zone = (await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]))[0]!.timezone;
  const rule = matchAssignRule(await assignRules(agencyId), { tags: thread.tags ?? [], kind: facts.person?.kind, time: run.timeAt(zone), channel: facts.channel, category: thread.category, language: facts.language, body: facts.body, from: facts.from, subject: thread.subject, officeOpen: await (await import('./rules-run.js')).officeOpenAt(agencyId, thread.queue_id), hasMember: Boolean(thread.member_id), careManagerId: facts.careManagerId });
  let assigneeId: string | null = null; let queueId: string | null = thread.queue_id;
  if (rule) {
    const then = rule.then;
    if (then.assign === 'care_manager') assigneeId = facts.careManagerId ?? null;
    else if (then.assign === 'user') assigneeId = then.userId ?? null;
    else if (then.assign === 'queue') queueId = then.queueId ?? queueId;
    if (then.queueId) queueId = then.queueId;
    if (then.priority || then.tags?.length) await query(`update ${T} set priority = coalesce($2, priority), tags = (select array(select distinct unnest(coalesce(tags, '{}') || $3::text[]))) where id = $1`, [thread.id, then.priority ?? null, then.tags ?? []]);
    await query(`update msg_rule set matched_count = matched_count + 1, last_matched_at = $2 where id = $1`, [rule.id, now()]);
    if (then.replyTemplateId) await (await import('./rules-run.js')).applyRule(agencyId, thread, { ...rule, then: { replyTemplateId: then.replyTemplateId } }, { channel: facts.channel, person: facts.person ?? null }, 'new').catch(logFailure('Automatic reply by a rule'));
  }
  if (!queueId) {
    const byCategory = thread.category ? await query<{ id: string }>(`select id from o_message_queue where agency_id = $1 and active is not false and deleted_at is null and $2 = any(coalesce(categories, '{}')) limit 1`, [agencyId, thread.category]) : [];
    queueId = byCategory[0]?.id ?? (await query<{ id: string }>(`select id from o_message_queue where agency_id = $1 and is_default = true and deleted_at is null limit 1`, [agencyId]))[0]?.id ?? null;
  }
  await assignThread(agencyId, thread, { ...(assigneeId ? { assigneeId } : {}), queueId }, null, rule ? `rule: ${rule.name}` : undefined);
  await refreshDue(agencyId, thread.id);
  if (rule?.then.replyMinutes) await run.setReplyTarget(agencyId, thread.id, rule.then.replyMinutes);
}

/** Sets when the reply is due from the team inbox's target (or the agency's default target). */
export async function refreshDue(agencyId: string, threadId: string): Promise<void> {
  const [row] = await query<{ waiting_since: Date | null; target: number | null; hours: unknown; id: string; timezone: string; settings: Record<string, unknown>; name: string; phone: string | null }>(
    `select t.waiting_since, coalesce((t.custom->>'target_minutes')::int, case when t.first_responded_at is null then q.first_response_minutes else coalesce(q.next_response_minutes, q.first_response_minutes) end) as target, q.office_hours as hours, a.id, a.timezone, a.settings, a.name, a.phone from ${T} t join agency a on a.id = t.agency_id left join o_message_queue q on q.id = t.queue_id where t.id = $1 and t.agency_id = $2`, [threadId, agencyId]);
  if (!row) return;
  const target = row.target ? Number(row.target) : messagingSettings(row).responseTargetMinutes;
  // The target counts only while the office is open. Somebody who no longer waits is no longer escalated.
  const office = row.waiting_since && target ? await officeOf(row, row.hours) : null; const due = office ? addOpenMinutes(office, new Date(row.waiting_since!), target!) : firstResponseDue(row.waiting_since, target);
  await query(`update ${T} set first_response_due_at = $2, escalated_at = case when waiting_since is null then null else escalated_at end where id = $1`, [threadId, due]);
}

// ---------- Creating ----------

export interface NewParticipant { object?: string; id?: string; userId?: string; address?: string; name?: string }

export async function addParticipant(agencyId: string, threadId: string, input: NewParticipant, options: { primary?: boolean } = {}): Promise<ParticipantRow> {
  const at = now();
  if (input.userId) {
    const existing = await query<ParticipantRow>(`select * from msg_participant where thread_id = $1 and user_id = $2 limit 1`, [threadId, input.userId]);
    if (existing[0]) { await query(`update msg_participant set follower = true where id = $1`, [existing[0].id]); return existing[0]; }
    const name = await personName(agencyId, input.userId);
    if (!name) throw badRequest('That person is not on your team.');
    return (await query<ParticipantRow>(`insert into msg_participant (agency_id, thread_id, kind, user_id, name, follower, created_at) values ($1,$2,'staff',$3,$4,true,$5) returning *`, [agencyId, threadId, input.userId, name, at]))[0]!;
  }
  if (input.object && input.id) {
    if (!PERSON_OBJECTS.includes(input.object as never)) throw badRequest('Choose a member, a helper, a contact or a lead.');
    const person = await loadPerson(agencyId, input.object, input.id);
    if (!person) throw notFound('Person');
    const existing = await query<ParticipantRow>(`select * from msg_participant where thread_id = $1 and ref_object = $2 and ref_id = $3 limit 1`, [threadId, input.object, input.id]);
    if (existing[0]) return existing[0];
    return (await query<ParticipantRow>(
      `insert into msg_participant (agency_id, thread_id, kind, ref_object, ref_id, name, phone, email, about_member_id, is_primary, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [agencyId, threadId, kindOf(input.object), input.object, input.id, person.name || 'No name', person.phone, person.email, person.memberId, options.primary === true, at]))[0]!;
  }
  if (input.address) {
    const sms = !input.address.includes('@');
    const address = normalizeAddress(sms ? 'sms' : 'email', input.address);
    if (!address) throw badRequest('Enter a 10-digit phone number or an email address.');
    return (await query<ParticipantRow>(`insert into msg_participant (agency_id, thread_id, kind, name, phone, email, is_primary, created_at) values ($1,$2,'unknown',$3,$4,$5,$6,$7) returning *`,
      [agencyId, threadId, input.name?.trim() || address, sms ? address : null, sms ? null : address, options.primary === true, at]))[0]!;
  }
  throw badRequest('Choose who the conversation is with.');
}

export interface NewThread { subject?: string; person?: NewParticipant | null; memberId?: string | null; linked?: { object: string; id: string } | null; queueId?: string | null; assigneeId?: string | null; category?: string | null; priority?: string | null; sensitive?: boolean; tags?: string[]; /** The sender ran the may-share check for exactly what is sent. */ shareChecked?: boolean }

/** The sensitive tags of a record that a conversation is about to be linked to. The person has opened it, or it is not found. */
async function tagsOfLinked(ctx: Ctx, object: string, id: string, memberId: string | null | undefined): Promise<string[]> {
  if (!getObject(object)) return []; const record = await getRecord(ctx, object, id, { audit: false }) as Record<string, unknown>; const tags = Array.isArray(record.sensitive_tags) ? record.sensitive_tags as string[] : [];
  // A lead has no member yet; its conversation opens with the lead itself.
  if (memberId && object !== 'member' && record.member_id && record.member_id !== memberId) throw badRequest('This record belongs to another member. Choose one of the member in this conversation.');
  if (tags.length && !memberId && object !== 'lead') throw badRequest('This record is restricted. Link the conversation to its member first.');
  return tags;
}
/** A conversation about a tagged case or referral is as closed as that record, before anything in it names the record. */
async function closeWithLinked(ctx: Ctx, threadId: string, tags: string[]): Promise<void> {
  const { tagsFollow } = await import('../security/sensitive-records.js'); await tagsFollow(ctx, 'conversation', { id: threadId }, tags); openAlso(threadId);
}
async function linkName(ctx: Ctx, object: string, id: string): Promise<string> {
  if (!getObject(object)) throw badRequest('That kind of record cannot be linked.');
  const record = await getRecord(ctx, object, id);
  // The name of a link lies beside the conversation, unsealed: a tagged record is named by its number.
  if ((record as Record<string, unknown>).sensitive_tags) return String(record.number ?? 'Restricted');
  return String((record as Record<string, unknown>)._name ?? record.number ?? 'Record');
}

/** Channel choices for a message to someone before any conversation exists (the compose window). */
export async function composeOptions(ctx: Ctx, input: { object?: string; id?: string; address?: string; name?: string }) {
  if (!ctx.can('conversation.create')) throw forbidden('Your role cannot start conversations.');
  if (input.object && input.id) {
    const person = await loadPerson(ctx.agency.id, input.object, input.id);
    if (!person) throw notFound('Person');
    await getRecord(ctx, person.object, person.id);
    const participant = { ref_object: person.object, ref_id: person.id } as unknown as ParticipantRow;
    return { ...await channelOptions(ctx.agency, null as unknown as ThreadRow, participant), care_warning: await careWarning(ctx, person) };
  }
  const address = String(input.address ?? '').trim();
  if (!address) throw badRequest('Choose who the message is for.');
  const email = address.includes('@');
  const participant = { kind: 'external', name: input.name ?? null, phone: email ? null : normalizeAddress('sms', address), email: email ? normalizeAddress('email', address) : null } as unknown as ParticipantRow;
  // Whose number or address this is. Only the people whose record this person may open: that somebody else has it is not told.
  const at = normalizeAddress(email ? 'email' : 'sms', address); const people: Array<{ object: string; id: string; name: string }> = [];
  for (const one of at ? await peopleOnAddress(ctx.agency.id, email ? 'email' : 'sms', at) : []) if (await getRecord(ctx, one.object, one.id, { audit: false }).catch(ifMissing(null))) people.push({ object: one.object, id: one.id, name: one.name || 'No name' });
  return { ...await channelOptions(ctx.agency, null as unknown as ThreadRow, participant), people };
}

export async function createThread(ctx: Ctx, input: NewThread): Promise<ThreadRow> {
  if (!ctx.can('conversation.create')) throw forbidden('Your role cannot start conversations.');
  const person = input.person?.object && input.person.id ? await loadPerson(ctx.agency.id, input.person.object, input.person.id) : null;
  if (input.person?.object && !person) throw notFound('Person');
  // Opening the person's record through the engine applies the usual access rules to it.
  if (person) await getRecord(ctx, person.object, person.id);
  // An outside care team member hears about the member only when that may be shared. A summary asked for its own kinds of information already.
  if (person?.object === 'care_team_member' && !input.shareChecked) { const no = await careWarning(ctx, person); if (no) throw badRequest(`This message cannot be sent. ${no}`); }
  const memberId = input.memberId ?? person?.memberId ?? (input.linked?.object === 'member' ? input.linked.id : null);
  if (!person && memberId) await getRecord(ctx, 'member', memberId);
  const linked = input.linked ?? (person && person.object !== 'member' ? { object: person.object, id: person.id } : null);
  const closing = linked ? await tagsOfLinked(ctx, linked.object, linked.id, memberId) : [];
  const linkedName = linked ? await linkName(ctx, linked.object, linked.id) : null;
  const subject = input.subject?.trim() || (person ? `Conversation with ${person.name}` : input.person?.address ? `Conversation with ${input.person.address}` : 'New conversation');
  const record = await createRecord(ctx, 'conversation', {
    subject: subject.slice(0, 200), status: 'open', priority: input.priority ?? 'normal', category: input.category ?? null, queue_id: input.queueId ?? null,
    assignee_id: input.assigneeId === undefined ? ctx.user.id : input.assigneeId, member_id: memberId, sensitive: input.sensitive === true, tags: input.tags ?? [], owner_id: input.assigneeId === undefined ? ctx.user.id : input.assigneeId,
  });
  if (closing.length) await closeWithLinked(ctx, record.id, closing);
  await query(`update ${T} set linked_object = $2, linked_id = $3, linked_name = $4, external_address = $5, message_count = 0 where id = $1`,
    [record.id, linked?.object ?? null, linked?.id ?? null, linkedName, !person && input.person?.address ? normalizeAddress(input.person.address.includes('@') ? 'email' : 'sms', input.person.address) : null]);
  if (input.person) await addParticipant(ctx.agency.id, record.id, input.person, { primary: true });
  await addParticipant(ctx.agency.id, record.id, { userId: ctx.user.id });
  if (linked) await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [ctx.agency.id, record.id, linked.object, linked.id, linkedName, ctx.user.id, now()]);
  if (linked && await restrictedEpisode(ctx, linked.object, linked.id)) await keepSensitive(ctx, record.id, linked.id, input.sensitive === true);
  if (linked?.object === 'episode') await copyLinks(record.id);
  return threadFor(ctx, record.id);
}

// ---------- The sending decision ----------

export const unsubscribeToken = (agencyId: string, address: string): string => {
  const data = Buffer.from(`${agencyId}|${address}`).toString('base64url');
  return `${data}.${createHmac('sha256', env.BETTER_AUTH_SECRET).update(`unsubscribe:${data}`).digest('base64url').slice(0, 32)}`;
};
export const readUnsubscribeToken = (token: string): { agencyId: string; address: string } | null => {
  const [data, sig] = token.split('.');
  if (!data || !sig || createHmac('sha256', env.BETTER_AUTH_SECRET).update(`unsubscribe:${data}`).digest('base64url').slice(0, 32) !== sig) return null;
  const [agencyId, ...rest] = Buffer.from(data, 'base64url').toString('utf8').split('|');
  return agencyId && rest.length ? { agencyId, address: rest.join('|') } : null;
};
export const publicApiUrl = apiBaseUrl;

export interface DecideInput {
  person: Person | null; participant?: Pick<ParticipantRow, 'kind' | 'phone' | 'email' | 'name'> | null; channel: Channel; purpose: Purpose; body: string; subject?: string | null;
  fromApprovedTemplate: boolean; /** A person wrote these words for this message. Only such words may go by text without an approved template, when the agency allows it: a template nobody approved never does. */ typed?: boolean; /** An announcement to many people: its email carries a way to unsubscribe. */ bulk?: boolean; /** The words are not in the person's language. */ otherLanguage?: boolean; /** Said instead of the general wording reason, e.g. when one language version is not approved. */ wordingNote?: string | null; urgentReason?: string | null; recipients?: number; excludeOutboxId?: string | null; signature?: string | null; at?: Date; memberSafetyHoldSensitive?: boolean;
  /** What a message of the product is for (send.ts): it says whether it may go out after the case closed, and whether the number must be confirmed first. */ use?: SendUse; episodeId?: string | null; /** Tells the person that something waits, or is an announcement: not a message that staff write to this person. */ notice?: NoticeEvent | true; /** What the text is about, when neither the use nor the purpose says it. */ topic?: Topic; /** An answer to what the person just did or asked for (see uses.ts). */ answer?: boolean;
  /** The words with their formatting, and the signature with its own (email). */ doc?: RichDoc | null; signatureDoc?: RichDoc | null; /** Others get this email too: the link that stops email belongs to one person, so it stays out. */ copies?: boolean;
}
export interface Decided { /** Keeps what the visibility check said about a helper. */ keepSeen?: () => Promise<void>; decision: SendDecision; outside: { subject: string | null; body: string; html?: string | null } | null; address: string | null; connectionReason: string | null; settings: MessagingSettings; sharedWith: number; /** The words were replaced: no file, formatting, staff or agency name goes along. */ discreet: boolean }

/** Texts without a written agreement have to be free to the person who gets them. Until the contract of the number says so, they stay off. Nothing real leaves a simulator, so nothing can cost anybody there. */
async function mayCost(agencyId: string, address: string): Promise<string | null> {
  if (!adapterFor('sms')?.live || !(await reachesOutside(agencyId, 'text'))) return null; const n = await numberFor(agencyId, address); if (n?.free_to_member === 'yes') return null;
  return `Without a written agreement a text must be free to the person, and that is not confirmed for ${n ? `the number “${n.label}”` : 'your texting number'}. Ask for the agreement, or record it in Setup, Texting and email.`;
}
/** The person wrote in this conversation in the last 24 hours, so what staff write back is an answer. */
const isAnswer = async (agencyId: string, threadId: string, at: Date) => (await query(`select 1 from msg_message where agency_id = $1 and thread_id = $2 and direction = 'in' and channel in ('secure', 'sms', 'email') and created_at > $3 and deleted_at is null limit 1`, [agencyId, threadId, new Date(at.getTime() - 86400_000)])).length > 0;
/** Runs every sending rule for one person and one channel, with the facts as they are right now. */
export async function decide(agency: AgencyRow, input: DecideInput): Promise<Decided> {
  const settings = messagingSettings(agency);
  const at = input.at ?? now();
  const { person, channel } = input;
  const outsideChannel = channel === 'sms' || channel === 'email';
  // During a safety hold the only outside wording is "Please call us"; the channel list shows what that purpose would allow.
  const purpose: Purpose = input.memberSafetyHoldSensitive && person?.safetyHold && person.kind === 'member' ? 'sensitive' : input.purpose;
  const toSafe = channel === 'sms' && purpose === 'sensitive' && person?.kind === 'member';
  const address = !outsideChannel ? null : toSafe ? normalizeAddress('sms', person!.safePhone) : person ? addressOf(person, channel) : normalizeAddress(channel, channel === 'sms' ? input.participant?.phone : input.participant?.email);
  const state = outsideChannel ? await addressState(agency.id, channel, address, person ? { object: person.object, id: person.id } : null) : { verified: false, optedOut: false, sharedWith: 0 };
  const counts = channel === 'sms' && !(input.answer ?? (input.use ? 'answers' in SEND_USES[input.use] : false)) ? await recentCount(agency.id, channel, address, at, input.excludeOutboxId) : { day: 0, week: 0 };
  const use: SendUseRule | null = input.use ? SEND_USES[input.use] : null; const caseClosed = use && !use.afterClose && person?.memberId ? await caseIsClosed(agency.id, person.memberId, input.episodeId ?? null) : false;
  // Staff-assisted members get no notices, and each member may turn kinds of notices off. What the person asked for a moment ago, and what staff write to them, is neither.
  const asked = input.notice ?? (!use && purpose === 'secure_prompt' ? 'message' : undefined); const notifies = person?.kind === 'member' && (use ? !use.answers : Boolean(asked)); const event = !notifies ? null : typeof asked === 'string' ? asked : use?.event ?? null;
  const lang = langOf(person?.language); const unsubscribeUrl = channel === 'email' && input.bulk && address && !input.copies ? `${publicApiUrl()}/api/messaging/unsubscribe/${unsubscribeToken(agency.id, address)}` : null; const notice = [settings.emailNotice, settings.languageNotice].filter(Boolean).join('\n\n') || null;
  // Discreet notifications: only the product's own words leave. Words that somebody typed, or an announcement, would be lost, so they do not go at all.
  const discreet = outsideChannel && person?.discreet === true;
  const quiet = discreet ? discreetWords(channel, purpose === 'sensitive' ? 'call' : use ? use.discreet : purpose === 'secure_prompt' ? 'site' : 'none', { text: input.body, name: settings.discreetName, phone: settings.helpPhone, onSite: person!.appAccess, lang, unsubscribeUrl }) : null;
  const lost = !discreet || quiet ? null : use?.discreet === 'none' || (!use && purpose !== 'secure_prompt' && purpose !== 'sensitive') ? `${discreetBecause(agency)}, so a message with its own words does not go by text or email. Send a secure message, or call.` : channel === 'sms' && !settings.discreetName?.trim() ? noName(agency) : `${discreetBecause(agency)}, and there is no phone number to put in the message. Add “Phone number for help” in Setup, Texting and email.`;
  const mailing = contactOf(agency).mailing; const postal = channel === 'email' && (input.recipients ?? 1) > 1 ? addressLine(mailing?.street ? mailing : (agency as { address?: Record<string, string> | null }).address) || null : null;
  // Members and helpers agree to texts per number and topic. Business contacts and leads have one yes or no on their record.
  const topic = use?.topic ?? input.topic ?? topicOf(purpose); const agreed = channel === 'sms' && address && (person?.kind === 'member' || person?.kind === 'helper') ? await agreementFacts(agency.id, person, channel, address) : null; const onNumber = agreed !== null && restsOnNumber(agreed, topic);
  const outside: Decided['outside'] = discreet ? quiet ?? { subject: null, body: '' } : outsideChannel ? composeOutside(channel, purpose, input.body, {
    agencyName: settings.displayName, urgent: input.urgentReason != null, link: settings.secureLink, subject: input.subject, signature: input.signature, notice, lang, unsubscribeUrl, postal,
  }) : null;
  if (outside && !discreet && channel === 'email' && (purpose === 'operational' || purpose === 'action_prompt') && ((input.doc && isFormatted(input.doc)) || (input.signatureDoc && isFormatted(input.signatureDoc))))
    outside.html = emailHtml(agency, outside.body, publicApiUrl(), { inner: docHtml(input.doc ?? textDoc(input.body), input.signatureDoc ?? (input.signature ? textDoc(input.signature) : null)) });
  // A text that rests on the number given for care carries a number to call (COMM-149); a message that fell back to English says where to call in Spanish (COMM-260).
  if (outside && !discreet && channel === 'sms' && settings.helpPhone && (purpose !== 'sensitive' || onNumber)) {
    const digits = settings.helpPhone.replace(/\D/g, ''); const has = outside.body.replace(/\D/g, '').includes(digits);
    const extra = input.otherLanguage && lang === 'es' ? `Para hablar en español llame al ${settings.helpPhone}.` : onNumber && !has ? `${lang === 'es' ? 'Llame al' : 'Call'} ${settings.helpPhone}.` : null;
    if (extra) outside.body = outside.body.replace(/(\s*)(Reply STOP|Responda STOP|$)/, (_m, _s, stop: string) => ` ${extra}${stop ? ` ${stop}` : ''}`);
  }
  const agreement = agreed && !use?.toWriter ? agreementProblem(agreed, topic, settings.givenTopics, outside!.body, onNumber ? await mayCost(agency.id, address!) : null, discreet || Boolean(settings.helpPhone)) : null;
  // A helper hears only of what the one visibility check lets them hear (PORT-057). Who signs was decided before a document went to them, so its episode is not asked again.
  const part = person?.kind === 'helper' ? partOf(input.use, typeof input.notice === 'string' ? input.notice : undefined) : null;
  const seen = part ? await helperMay(agency.id, person!.id, { scope: part, episodeId: input.use === 'signature_request' || input.use === 'form_request' ? null : input.episodeId ?? null }, 'notice') : null;
  const decision = evaluateSend({
    channel, purpose, body: input.body, outsideBody: outside?.body, subject: channel === 'email' ? outside?.subject : null, fromApprovedTemplate: input.fromApprovedTemplate, now: at,
    urgent: input.urgentReason === undefined || input.urgentReason === null ? null : { reason: input.urgentReason }, postal,
    agency: { name: settings.displayName, timeZone: agency.timezone, quietStart: settings.quietStart, quietEnd: settings.quietEnd, caps: { perDay: settings.capPerDay, perWeek: settings.capPerWeek }, freeTextAllowed: settings.freeTextSms && input.typed === true, maxSmsLength: use?.toWriter ? null : settings.maxSmsLength, requireVerified: settings.requireVerified && use?.confirmed !== false && (!person || person.kind === 'member' || person.kind === 'helper') },
    recipient: {
      kind: person?.kind ?? 'unknown', address, permission: use?.toWriter ? true : person ? (channel === 'sms' ? person.okText : channel === 'email' ? person.okEmail : true) : null, verified: state.verified || (toSafe && Boolean(address)), optedOut: state.optedOut, agreement, restsOnNumber: onNumber, unsafeToText: person?.unsafeToText === true, staffAssisted: notifies && person!.staffAssisted === true, turnedOff: event && (channel === 'sms' || channel === 'email') ? turnedOff(person!.noticesOff, event, channel) : null, discreet: discreet ? { problem: lost } : null, noSafePhone: toSafe && !address,
      timeZone: person?.timeZone, quietStart: person?.quietStart, quietEnd: person?.quietEnd, appAccess: person?.appAccess ?? false, doNotContact: person?.doNotContact, noBulk: person?.noBulk,
    },
    member: person ? { safetyHold: person.safetyHold, deceased: person.deceased, caseClosed, unsafeContact: outsideChannel && person.memberId ? await safeContactProblem(agency.id, person.memberId, dayIn(agency.timezone, now()), address) ?? (channel === 'sms' || channel === 'email' ? person.memberRule?.[channel] ?? null : null) : null } : null, helper: person?.helper ? { ...person.helper, refused: seen && !seen.decision.allow ? WHY[seen.decision.reason] : null } : null, sentLastDay: counts.day, sentLastWeek: counts.week, recipients: input.recipients ?? 1,
  });
  if (outsideChannel && !person && decision.checks.some((c) => c.code === 'permission' && !c.passed)) {
    const check = decision.checks.find((c) => c.code === 'permission')!;
    check.message = `No record has this ${channel === 'sms' ? 'phone number' : 'email address'}. Add it to a member, helper or contact, or choose the person.`;
    decision.reasons = reasonsOf(decision.checks);
  }
  if (input.wordingNote) {
    const check = decision.checks.find((c) => c.code === 'wording' && !c.passed);
    if (check) { check.message = input.wordingNote; decision.reasons = reasonsOf(decision.checks); }
  }
  const connectionReason = outsideChannel && !adapterFor(channel) ? `${channel === 'sms' ? 'Texting' : 'Email'} is not connected yet. Ask your administrator to connect it in Setup.` : null;
  return { decision, outside, address, connectionReason, settings, sharedWith: state.sharedWith, discreet, ...(seen ? { keepSeen: seen.keep } : {}) };
}

export async function logBlocked(entry: { agencyId: string; channel: string; address: string | null; person: Person | null; threadId?: string | null; messageId?: string | null; broadcastId?: string | null; purpose: string; outcome: 'blocked' | 'held'; reasons: string[]; checks: unknown[]; userId: string | null; about?: { object: string; id: string } | null; templateId?: string | null }): Promise<void> {
  await query(
    `insert into msg_block_log (agency_id, channel, to_address, person_object, person_id, member_id, thread_id, message_id, broadcast_id, purpose, outcome, reasons, checks, created_by, created_at, related_object, related_id, template_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [entry.agencyId, entry.channel, entry.address, entry.person?.object ?? null, entry.person?.id ?? null, entry.person?.memberId ?? null, entry.threadId ?? null, entry.messageId ?? null, entry.broadcastId ?? null, entry.purpose, entry.outcome,
      JSON.stringify(entry.reasons), JSON.stringify(entry.checks), entry.userId, now(), entry.about?.object ?? null, entry.about?.id ?? null, entry.templateId ?? null]);
  // Stopped for the safety check: somebody is asked to make it.
  if (entry.person?.memberId && (entry.checks as Array<{ code?: string; passed?: boolean }>).some((c) => c.code === 'safe_contact' && !c.passed)) await askSafeContactFor(entry.agencyId, entry.person.memberId).catch(logFailure('Safety check task'));
}

// ---------- Templates ----------

export interface TemplateRow extends TemplateVariant { name: string; channel: string; purpose: Purpose; subject: string | null; body: string; approved: boolean | null; scope: string | null; owner_id: string | null; folder: string | null; shortcut: string | null }

export async function templatesFor(agencyId: string, userId: string | null): Promise<TemplateRow[]> {
  return query<TemplateRow>(
    `select id, name, channel, purpose, language, variant_of_id, subject, body, approved, active, scope, owner_id, folder, shortcut, used_for from o_message_template
      where agency_id = $1 and deleted_at is null and (coalesce(scope, 'team') = 'team' or owner_id = $2 or $2 is null or (scope = 'group' and team_id in (select m.team_id::text from membership m where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'))) order by name`, [agencyId, userId]);
}

/** A template filled in for one person, in their language when a version exists. `more` adds groups of merge fields of the caller, for example {{event.date}}. */
export async function renderFor(agency: AgencyRow, templates: TemplateRow[], templateId: string, person: Person | null, me: { name: string; title?: string | null } | null, more: MergeData = {}) {
  const settings = messagingSettings(agency);
  const { template, usedFallback } = pickVariant(templates, templateId, person?.language, settings.defaultLanguage);
  if (!template) throw badRequest('That template no longer exists.');
  const member = person?.kind === 'helper' && person.memberName ? { firstName: person.memberName.split(' ')[0] ?? '', lastName: person.memberName.split(' ').slice(1).join(' '), name: person.memberName } : null;
  const own = mergeData(person, { agency: { name: settings.displayName, phone: settings.helpPhone }, me, link: settings.secureLink, member });
  // The links of a particular appointment stand beside the member website's own.
  const data = { ...more, ...own, link: { ...(more as { link?: Record<string, unknown> } | undefined)?.link, ...own.link } };
  const body = renderTemplate(template.body, data);
  const subject = template.subject ? renderTemplate(template.subject, data) : null;
  return { template, usedFallback, body: body.text, subject: subject?.text ?? null, missing: [...new Set([...body.missing, ...(subject?.missing ?? [])])] };
}

// ---------- Sending ----------

const NO_COPIES = { copies: [] as Copy[], problems: [] as string[] };

/** The files of a message, read from the store and never from what the screen says about them: each belongs to this conversation or was just attached by this person. */
/** What staff are told before they write to a family member, a helper or an outside care team member about care, or null when care may be discussed. */
async function careWarning(ctx: Ctx, person: Pick<Person, 'object' | 'id' | 'memberId'> | null): Promise<string | null> {
  if (person?.object === 'care_team_member') return (await import('../clinical/care-team-contact.js')).careTeamProblem(ctx, person.id);
  if (person?.object !== 'member_contact' || !person.memberId) return null;
  const { mayBeTold } = await import('../portal/service.js');
  const told = (await mayBeTold(ctx, person.memberId)).get(person.id);
  return told && (told.basis === 'consent' || told.basis === 'authority') ? null : told?.words ?? 'May discuss care: no.';
}

async function filesFor(ctx: Ctx, threadId: string, input: SendInputBody, person: Person | null, about: string | null, purpose: Purpose): Promise<MessageRow['attachments']> {
  const ids = [...new Set((input.attachments ?? []).map((a) => a.id))]; if (!ids.length) return [];
  const rows = await filesById(ctx.agency.id, ids);
  if (rows.length !== ids.length || rows.some((r) => r.object !== 'conversation' || (r.record_id ? r.record_id !== threadId : r.uploaded_by !== ctx.user.id))) throw badRequest('A file is missing. Attach it again.');
  if (input.channel === 'sms') throw badRequest('A text cannot carry files. Send them by secure message.');
  const warning = input.channel === 'note' ? null : await careWarning(ctx, person);
  if (warning) throw badRequest(`Files cannot go to this person. ${warning}`);
  if (input.channel === 'email' || input.channel === 'secure') {
    // A document from a member's record goes to that member, inside the member website.
    const own = rows.filter((r) => r.description?.startsWith('member:'));
    if (own.length && (input.channel === 'email' || person?.kind !== 'member' || own.some((r) => r.description !== `member:${person.id}`)))
      throw badRequest(`${own[0]!.name} is from a member’s record. ${input.channel === 'email' ? 'Send it by secure message, or share it from Documents.' : 'It can only go to that member. Share it from Documents instead.'}`);
  }
  if (input.channel === 'email') {
    if (purpose === 'sensitive' || purpose === 'secure_prompt') throw badRequest('This email is only a notification, so it can’t have attachments. Remove the files.');
    if (rows.reduce((n, r) => n + r.size, 0) > EMAIL_FILES_LIMIT) throw badRequest('Attachments can total up to 25 MB. Remove one or share it from Documents.');
    if (about && !input.filesChecked && !input.dryRun) throw fieldError('filesChecked', 'Confirm that the files hold no health or identity details. Send anything else by secure message.');
  }
  return ids.map((id) => { const r = rows.find((x) => x.id === id)!; return { id, name: r.name, mime: r.mime, size: r.size }; });
}
const claimFiles = async (ctx: Ctx, threadId: string, files: MessageRow['attachments']) => { if (files.length) await query(`update attachment set record_id = $1 where agency_id = $2 and id = any($3::uuid[]) and record_id is null`, [threadId, ctx.agency.id, files.map((f) => f.id)]); };
const dropDraft = (ctx: Ctx, id: string) => query(`delete from msg_draft where id = $1 and agency_id = $2 and (user_id = $3 or shared)`, [id, ctx.agency.id, ctx.user.id]);

/** Says in plain words which merge fields have no value and where to fill them in. */
export function missingText(missing: string[]): string {
  if (missing.some((key) => key.startsWith('appointment.') || key === 'link.appointment' || key === 'link.video')) return 'This template is for messages about an appointment, which are sent from the calendar. Choose another template.';
  const labels = missing.map((key) => MERGE_FIELDS.find((f) => f.key === key)?.label.toLowerCase() ?? key);
  const agency = missing.some((key) => key.startsWith('agency.') || key.startsWith('link.'));
  const personal = missing.some((key) => !key.startsWith('agency.') && !key.startsWith('link.'));
  return `This template needs information that is missing: ${labels.join(', ')}. ${[agency ? 'Add it under Setup, Texting and email.' : '', personal ? 'Fill it in on the person’s record or your profile.' : ''].filter(Boolean).join(' ')} Or choose another template.`;
}

export interface SendInputBody {
  /** Email only: one of the writer's saved signatures, chosen by name. */ signatureName?: string | null;
  /** Email only: the words and files stay here; the email carries a link. */ secure?: SecureInput; channel: Channel; body?: string; /** The words with their formatting (email). The plain words are made from it. */ doc?: unknown; cc?: CopyInput[]; bcc?: CopyInput[]; /** Email: the team inbox whose name and reply address it goes out under, when not the conversation's own. */ fromQueueId?: string | null; /** Staff looked: the files hold no health or identity details. Asked for when a file goes by email about a member. */ filesChecked?: boolean;
  /** Waits the few seconds in which the person can take the message back. */ undo?: boolean; /** Leaves the conversation as it stands (a forward answers nobody). */ keepState?: boolean; draftId?: string | null; subject?: string | null; templateId?: string | null; purpose?: Purpose; participantId?: string | null; urgentReason?: string | null;
  attachments?: MessageRow['attachments']; scheduledAt?: string | null; thenStatus?: 'open' | 'pending' | 'closed' | null; /** Tells the person that a secure message waits. 'auto' uses what they agreed to: a text, else an email. */ promptBy?: 'auto' | 'sms' | 'email' | null; dryRun?: boolean; /** Sent and put aside in one step: nothing is sent when the conversation can’t be snoozed. */ snoozeUntil?: string | null;
}

export interface SendResult {
  outcome: 'sent' | 'queued' | 'held' | 'blocked' | 'preview'; message: MessageRow | null; reasons: string[]; checks: SendDecision['checks'];
  outside: Decided['outside']; /** Until when the message can be taken back. */ undoUntil?: Date | null; sendAt: Date | null; simulated: boolean; missing: string[]; usedFallbackLanguage: boolean; prompt?: SendResult | null; /** Why nobody was told by text or email (promptBy 'auto'). */ noNotice?: string[];
}

/** Nothing about a member goes to somebody they asked us not to share with (compliance/limits.ts): family, helpers, partners and people without a record. An outside care team member has a check of their own. */
async function refuseLimited(ctx: Ctx, thread: Parameters<typeof aboutMember>[0], person: Person | null, name: string | null): Promise<void> {
  const about = aboutMember(thread, person); if (!about || person?.object === 'member' || person?.object === 'care_team_member') return;
  const [c] = person?.object === 'contact' ? await query<{ organization_id: string | null }>(`select organization_id from o_contact where agency_id = $1 and id = $2`, [ctx.agency.id, person.id]) : [];
  const kept = await anyLimit(ctx.agency.id, about, { name: person?.name ?? name, contactId: person?.object === 'member_contact' ? person.id : null }) ?? (c?.organization_id ? await anyLimit(ctx.agency.id, about, { organizationId: c.organization_id }) : null);
  if (kept) throw badRequest(`This message cannot be sent. ${limitWords(kept, person?.name ?? name)}`);
}
export async function sendMessage(ctx: Ctx, threadId: string, input: SendInputBody): Promise<SendResult> {
  const thread = await threadFor(ctx, threadId, 'edit');
  if (thread.merged_into_id) throw badRequest('This conversation was merged into another one. Reply there.');
  const at = now(); const snooze = input.snoozeUntil && !input.dryRun ? new Date(input.snoozeUntil) : null;
  // Asked before anything is sent, so that a refusal never comes after the message has left.
  if (snooze && (Number.isNaN(snooze.getTime()) || snooze <= at)) throw badRequest('Choose a time in the future.');
  if (snooze || (input.thenStatus === 'closed' && !input.dryRun)) await refuseInDanger(ctx, threadId);
  const participants = await participantsOf(threadId);
  const participant = input.channel === 'note' ? null : (input.participantId ? participants.find((p) => p.id === input.participantId) : participants.find((p) => p.kind !== 'staff' && p.is_primary) ?? participants.find((p) => p.kind !== 'staff')) ?? null;
  if (input.channel !== 'note' && !participant) throw badRequest('Add the person this conversation is with before replying.');
  const person = participant?.ref_object && participant.ref_id ? await loadPerson(ctx.agency.id, participant.ref_object, participant.ref_id) : null;
  if (input.channel !== 'note' && participant) await refuseLimited(ctx, thread, person, participant.name);
  const mine = await userSetting(ctx.agency.id, ctx.user.id);

  let doc = input.channel === 'email' && input.doc ? cleanDoc(input.doc) : null;
  let body = doc ? docText(doc).trim() : (input.body ?? '').trim();
  let subject = input.subject?.trim() || null;
  let typed = !input.templateId; let fromApprovedTemplate = false; let missing: string[] = []; let usedFallbackLanguage = false; let templateId: string | null = null; let wordingNote: string | null = null;
  let purpose: Purpose = input.purpose ?? (thread.sensitive ? 'sensitive' : 'operational');
  if (input.templateId) {
    const rendered = await renderFor(ctx.agency, await templatesFor(ctx.agency.id, ctx.user.id), input.templateId, person, { name: ctx.user.name, title: ctx.membership.title });
    templateId = rendered.template.id; missing = rendered.missing; usedFallbackLanguage = rendered.usedFallback;
    const settings = messagingSettings(ctx.agency);
    // Where texts must use approved wording, the template's own words are sent, not an edited copy.
    const locked = input.channel === 'sms' && !settings.freeTextSms;
    if (locked || !body) { body = rendered.body; doc = null; }
    if (!subject) subject = rendered.subject;
    fromApprovedTemplate = rendered.template.approved === true && (locked || body === rendered.body);
    typed = body !== rendered.body; // changed by the person: their words
    if (rendered.template.approved !== true) wordingNote = `The ${rendered.template.language && rendered.template.language !== 'english' ? `${rendered.template.language.replace(/_/g, ' ')} version of the ` : ''}template “${rendered.template.name}” is not approved for texts yet. Someone who can customize the product approves it under Message templates.`;
    else if (!fromApprovedTemplate) wordingNote = 'The template’s wording was changed, so it no longer counts as approved. Send the template as written, or send a secure message.';
    if (!input.purpose) purpose = rendered.template.purpose;
    if (missing.length && !input.dryRun && (locked || body === rendered.body)) throw badRequest(missingText(missing));
  }
  // An AI draft leaves a gap in square brackets where a fact was missing: such words never reach a member.
  const gap = input.channel !== 'note' && typed && !input.dryRun ? /\[[^[\]\n]{2,}\]/.exec(body)?.[0] : null; if (gap) throw badRequest(`Fill in or remove what stands in square brackets: ${gap}`);
  // What a helper would read about a sensitive matter is refused on every channel (COMM-115).
  if (thread.sensitive && input.channel !== 'note' && (input.channel !== 'secure' || person?.kind === 'helper')) purpose = 'sensitive';

  // Inside the member website there are two levels: private, and the most private, whose notice only asks for a call (COMM-107).
  if (input.channel === 'secure' && purpose !== 'sensitive') purpose = 'operational';

  const secure = input.channel === 'email' ? input.secure : undefined;
  if (secure && ((input.cc?.length ?? 0) > 0 || (input.bcc?.length ?? 0) > 0)) throw badRequest('A secure email can have only one recipient. Remove the Cc recipients.');
  // The files of a secure email are read on our page, so they are checked like any file, not like files that travel by email.
  if (secure && !body) throw badRequest('The email is empty.');
  // A sensitive or tagged conversation stays on the member website: its words are not put behind a link and a password.
  if (secure && (thread.sensitive || (thread as { sensitive_tags?: string[] | null }).sensitive_tags?.length)) throw badRequest('This conversation is sensitive. Send a secure message instead.');
  if (secure) purpose = 'secure_prompt';
  const files = await filesFor(ctx, threadId, secure ? { ...input, channel: 'secure' } : input, person, aboutMember(thread, person), secure ? 'operational' : purpose);
  if (doc) { doc = withPictures(doc, files); body = doc ? docText(doc).trim() : ''; }

  // ----- Internal note -----
  if (input.channel === 'note') {
    if (!body) throw badRequest('The note is empty.');
    if (input.dryRun) return { outcome: 'preview', message: null, reasons: [], checks: [], outside: null, sendAt: null, simulated: false, missing, usedFallbackLanguage };
    const mentions = mentionIds(body);
    for (const userId of mentions) if (userId !== ctx.user.id) await assertMayJoin(ctx.agency.id, userId, thread.member_id);
    const [message] = await query<MessageRow>(
      `insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_user_id, author_name, body, status, attachments, mentions, template_id, created_at, sent_at)
       values ($1,$2,'internal','note','staff',$3,$4,$5,'sent',$6,$7,$8,$9,$9) returning *`, [ctx.agency.id, threadId, ctx.user.id, ctx.user.name, body, JSON.stringify(files), mentions, templateId, at]);
    await claimFiles(ctx, threadId, files); if (input.draftId) await dropDraft(ctx, input.draftId);
    await touchThread(threadId, { direction: 'internal', channel: 'note', body, at });
    for (const userId of mentions) {
      if (userId === ctx.user.id) continue;
      const p = await addParticipant(ctx.agency.id, threadId, { userId }).catch(ifRefused(null));
      if (!p) continue;
      await query(`update msg_participant set mentioned_at = $2 where id = $1`, [p.id, at]);
      await notify(ctx.agency.id, userId, { event: 'message.mention', kind: 'mention', title: `${ctx.user.name} mentioned you in a conversation`, link: `/inbox?c=${threadId}` });
    }
    await addParticipant(ctx.agency.id, threadId, { userId: ctx.user.id });
    if (input.thenStatus || snooze) await updateThread(ctx, threadId, { ...(input.thenStatus ? { status: input.thenStatus } : {}), ...(snooze ? { snoozedUntil: snooze.toISOString() } : {}) });
    return { outcome: 'sent', message: message!, reasons: [], checks: [], outside: null, sendAt: null, simulated: false, missing, usedFallbackLanguage };
  }

  if (thread.status === 'closed' && !input.dryRun) await query(`update ${T} set status = 'open', closed_at = null where id = $1`, [threadId]);
  // The shared inbox's signature, else the writer's own: the one for replies when the conversation already has an email.
  const [inbox] = input.channel === 'email' && thread.queue_id ? await query<{ email_signature: string | null }>(`select email_signature from o_message_queue where id = $1 and agency_id = $2 and deleted_at is null`, [thread.queue_id, ctx.agency.id]) : [];
  const replying = input.channel === 'email' && mine.reply_signature_doc && (await query(`select 1 from msg_message where thread_id = $1 and channel = 'email' and status not in ('cancelled','blocked') limit 1`, [threadId])).length > 0;
  const picked = input.signatureName ? mine.named_signatures.find((x) => x.name === input.signatureName) : null;
  if (input.signatureName && !picked) throw badRequest('That signature no longer exists. Choose another.');
  const signatureDoc = input.channel !== 'email' ? null : picked ? picked.doc : inbox?.email_signature?.trim() ? textDoc(inbox.email_signature.trim()) : replying ? mine.reply_signature_doc : mine.signature_doc;
  const signature = input.channel !== 'email' ? null : signatureDoc ? docText(signatureDoc).slice(0, 1000) : mine.signature;
  const cc = input.channel === 'email' ? await findCopies(ctx, input.cc ?? []) : NO_COPIES; const bcc = input.channel === 'email' ? await findCopies(ctx, (input.bcc ?? [])) : NO_COPIES; const copies = [...cc.copies, ...bcc.copies];
  const answer = input.channel !== 'secure' && await isAnswer(ctx.agency.id, threadId, at);
  // An answer without a subject keeps the one of the email it answers, so that it stays in the other person's thread too.
  if (input.channel === 'email' && !subject && purpose === 'operational') subject = answerSubject((await query<{ subject: string }>(`select subject from msg_message where thread_id = $1 and channel = 'email' and subject is not null and status <> 'cancelled' and deleted_at is null order by created_at desc limit 1`, [threadId]))[0]?.subject);
  if (secure && env.NODE_ENV === 'production' && !publicBaseUrl().startsWith('https://')) throw badRequest('A secure email needs the site’s real https address. Your administrator sets it for the server (PUBLIC_WEB_URL).');
  const made = secure ? newSecureEmail(secure, { name: messagingSettings(ctx.agency).displayName, phone: messagingSettings(ctx.agency).helpPhone || ctx.agency.phone, lang: langOf(person?.language) }, ctx.agency.timezone, at) : null;
  const built = await decide(ctx.agency, { person, participant, channel: input.channel, purpose, body: made ? '' : body, subject: made ? null : subject, fromApprovedTemplate, typed, otherLanguage: usedFallbackLanguage, wordingNote, urgentReason: input.urgentReason, signature, at, answer, doc, signatureDoc, copies: copies.length > 0 });
  // Words a person typed go by text to a member or helper only after they agreed to texts that are not encrypted, and never from a sensitive conversation (COMM-110).
  const typedText = input.channel === 'sms' && typed && !fromApprovedTemplate && purpose === 'operational' && (person?.kind === 'member' || person?.kind === 'helper');
  const typedReasons = !typedText || !messagingSettings(ctx.agency).freeTextSms ? [] : sensitiveThread(thread) ? [SENSITIVE_TEXT]
    : await typedTextProblem(ctx.agency, person!);
  const plainMail = input.channel === 'email' && !secure && (typed || files.length > 0) && (person?.kind === 'member' || person?.kind === 'helper') && built.address;
  if (plainMail && !await heardAboutEmail(ctx.agency.id, person, built.address!)) typedReasons.push(emailWordsProblem(person));
  const copyReasons = [...typedReasons, ...cc.problems, ...bcc.problems, ...(copies.length && (purpose === 'sensitive' || purpose === 'secure_prompt') ? ['This email is only a notification, so it can’t have Cc recipients. Remove them.'] : [...(await copyProblems(ctx.agency, copies, { purpose, body, subject, about: aboutMember(thread, person), toAddress: built.address })).values()])];
  if (made && built.outside) built.outside = { subject: made.outside.subject, body: made.outside.body };
  const blocked = built.decision.outcome === 'block' || Boolean(built.connectionReason) || copyReasons.length > 0;
  // What stops a message is said; that it would also have waited until morning is not, or the writer believes it goes out.
  const waitsOnly = built.decision.outcome === 'hold' && blocked;
  const reasons = [...(waitsOnly ? [] : built.decision.reasons), ...(built.connectionReason ? [built.connectionReason] : []), ...copyReasons];
  const scheduled = input.scheduledAt ? new Date(input.scheduledAt) : null;
  if (scheduled && (Number.isNaN(scheduled.getTime()) || scheduled.getTime() < at.getTime() - 60_000)) throw badRequest('Choose a time in the future.');
  if (input.dryRun) return { outcome: 'preview', message: null, reasons, checks: built.decision.checks, outside: built.outside, sendAt: built.decision.sendAt, simulated: input.channel !== 'secure' && (await channelOf(ctx.agency.id, input.channel as 'sms' | 'email')).mode === 'simulator', missing, usedFallbackLanguage };

  const outsideChannel = input.channel === 'sms' || input.channel === 'email';
  // A chosen time counts, not the hour at which somebody writes; the writer hears when it falls in quiet hours.
  const planned = outsideChannel && scheduled && scheduled > at ? built.decision.urgentOverride ? { at: scheduled, why: null } : leavesAt(ctx.agency, person, scheduled) : null;
  if (planned && built.decision.outcome === 'hold') reasons.splice(0); if (planned?.why) reasons.push(planned.why);
  const sendAt = blocked ? null : planned ? planned.at : built.decision.outcome === 'hold' ? built.decision.sendAt : null;
  const waits = templateId ? (await query(`select 1 from o_message_template t left join o_message_template r on r.id = t.variant_of_id where t.id = $1 and t.agency_id = $2 and coalesce(r.next_allowed, t.next_allowed, false)`, [templateId, ctx.agency.id])).length > 0 : false;
  const undoUntil = !blocked && outsideChannel && !sendAt && input.undo && mine.undo_seconds > 0 ? new Date(at.getTime() + mine.undo_seconds * 1000) : null;
  // How the conversation stood, so that taking the message back puts it back too.
  const before = { status: thread.status, waiting_since: thread.waiting_since, escalated_at: thread.escalated_at, first_responded_at: thread.first_responded_at, snoozed_until: thread.snoozed_until, closed_at: thread.closed_at, last_message_at: thread.last_message_at, last_preview: thread.last_preview, channel: thread.channel };
  const status = blocked ? 'blocked' : outsideChannel ? (sendAt ? 'scheduled' : 'queued') : 'sent';
  const message = await transaction(async (q) => {
    const [row] = await q<MessageRow>(
      `insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_user_id, author_name, recipient_participant_id, to_address, subject, body, outside_body, status, purpose, urgent_reason, reasons,
                                attachments, template_id, meta, scheduled_at, sent_at, created_at, cc, bcc, doc)
       values ($1,$2,'out',$3,'staff',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) returning *`,
      [ctx.agency.id, threadId, input.channel, ctx.user.id, ctx.user.name, participant!.id, built.address, made ? subject : built.outside?.subject ?? subject, body, made ? null : built.outside?.body ?? null, status, purpose,
        built.decision.urgentOverride ? input.urgentReason : null, JSON.stringify(reasons), JSON.stringify(files), templateId,
        JSON.stringify({ checks: built.decision.checks.map((c) => ({ code: c.code, passed: c.passed, effect: c.effect })), ...(made ? { secure: { ends: made.expires, withdrawn: false } } : {}), shared_phone: built.sharedWith > 0, held_for_quiet_hours: built.decision.outcome === 'hold', language_fallback: usedFallbackLanguage, ...(outsideChannel && !blocked ? { before, undo_until: undoUntil } : {}), ...(files.length && input.filesChecked ? { files_checked_by: ctx.user.id } : {}) }), sendAt, status === 'sent' ? at : null, at,
        JSON.stringify(cc.copies), JSON.stringify(bcc.copies), doc ? JSON.stringify(doc) : null]);
    if (outsideChannel && !blocked) {
      const [outbox] = await q<{ id: string }>(
        `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_object, related_id, member_id, user_id, kind, meta, scheduled_at, next_attempt_at, created_by, created_at, cc, bcc, html)
         values ($1,$2,$3,$3,$4,$5,'queued','conversation',$6,$7,$8,'conversation',$9,$10,$11,$8,$12,$13,$14,$15) returning id`,
        [ctx.agency.id, input.channel, built.address, built.outside!.subject, built.outside!.body, threadId, person?.memberId ?? thread.member_id, ctx.user.id,
          JSON.stringify({ ...(made ? { secret: true } : {}), message_id: row!.id, thread_id: threadId, ...(input.channel === 'email' && input.fromQueueId ? { from_queue: input.fromQueueId } : {}), person_object: person?.object ?? null, person_id: person?.id ?? null, purpose, ...(typed ? { typed: true } : {}), ...(waits ? { next_allowed: true } : {}), staff_body: body, staff_subject: subject, from_template: fromApprovedTemplate,
            urgent_reason: built.decision.urgentOverride ? input.urgentReason : undefined, signature, recheck: true, ...(answer ? { answer: true } : {}), ...(doc ? { doc } : {}), ...(signatureDoc ? { signature_doc: signatureDoc } : {}), ...(files.length && !made ? { files: files.map((f) => f.id) } : {}) }), sendAt, sendAt ?? undoUntil, at,
          JSON.stringify(cc.copies), JSON.stringify(bcc.copies), built.outside!.html ?? null]);
      await q(`update msg_message set outbox_id = $2 where id = $1`, [row!.id, outbox!.id]);
      row!.outbox_id = outbox!.id;
      if (made) await keepSecureEmail(q, ctx.agency.id, row!.id, made, secure!.password, at);
    }
    return row!;
  });

  if (blocked) {
    await logBlocked({ agencyId: ctx.agency.id, channel: input.channel, address: built.address, person, threadId, messageId: message.id, purpose, outcome: 'blocked', reasons, checks: built.decision.checks, userId: ctx.user.id });
    await addParticipant(ctx.agency.id, threadId, { userId: ctx.user.id });
    // Only the number of messages stands against something urgent: it does not wait for tomorrow, somebody calls today.
    const against = built.decision.checks.filter((c) => !c.passed && c.effect === 'block');
    // Something urgent that no rule lets out, to a member: it does not wait, somebody calls today (COMM-150).
    if (input.urgentReason && against.length && (person?.kind === 'member' || against.every((c) => c.code === 'frequency'))) { await callAboutMessage(ctx, message.id, input.urgentReason); reasons.push('You have a task to call today instead.'); await query(`update msg_message set reasons = $2 where id = $1`, [message.id, JSON.stringify(reasons)]); message.reasons = reasons; }
    return { outcome: 'blocked', message, reasons, checks: built.decision.checks, outside: built.outside, sendAt: null, simulated: false, missing, usedFallbackLanguage };
  }
  if (built.decision.outcome === 'hold') await logBlocked({ agencyId: ctx.agency.id, channel: input.channel, address: built.address, person, threadId, messageId: message.id, purpose, outcome: 'held', reasons, checks: built.decision.checks, userId: ctx.user.id });
  await claimFiles(ctx, threadId, files); if (input.draftId) await dropDraft(ctx, input.draftId);
  if (built.decision.urgentOverride) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'message', object: 'conversation', recordId: threadId, recordLabel: thread.subject, summary: 'Sent a message during quiet hours as urgent', reason: input.urgentReason, ip: ctx.ip });
  if (templateId) await query(`update o_message_template set use_count = coalesce(use_count, 0) + 1 where id = $1`, [templateId]);
  await touchThread(threadId, { direction: 'out', channel: input.channel, body: input.keepState ? `Forwarded to ${person?.name ?? participant?.name ?? built.address ?? 'another person'}` : purpose === 'sensitive' ? 'Sensitive message' : body, at });
  if (!input.keepState) await query(`update ${T} set status = $2, waiting_since = null, escalated_at = null, first_responded_at = coalesce(first_responded_at, $3), snoozed_until = $4, closed_at = case when $2 = 'closed' then $3 else null end where id = $1`, [threadId, input.thenStatus ?? 'pending', at, snooze]);
  if (snooze && !input.keepState) await addEvent(ctx.agency.id, threadId, snoozedWords(ctx, snooze), { id: ctx.user.id, name: ctx.user.name });
  await addParticipant(ctx.agency.id, threadId, { userId: ctx.user.id });
  await markRead(ctx, threadId);

  let prompt: SendResult | null = null; let noNotice: string[] | undefined;
  if (input.channel === 'secure' && input.promptBy && person?.kind === 'member' && person.staffAssisted) { await tellInstead(ctx.agency.id, person.id, { what: 'a new secure message', key: `conversation:${threadId}`, fallback: ctx.user.id, again: true }); noNotice = ['The member doesn’t use the app and doesn’t get texts or emails. Their care manager has a task to tell them.']; }
  else if (input.channel === 'secure' && input.promptBy) {
    const by = input.promptBy === 'auto' ? await noticeChannel(ctx.agency, thread, participant!, person, message.id, at, purpose === 'sensitive') : { channel: input.promptBy, reasons: [] };
    if (!by.channel) noNotice = by.reasons;
    else prompt = await sendMessage(ctx, threadId, { channel: by.channel, purpose: purpose === 'sensitive' ? 'sensitive' : 'secure_prompt', body: 'You have a new secure message', participantId: participant!.id, thenStatus: input.thenStatus ?? 'pending' });
    // The notice is a message of its own and wakes the conversation; it was put aside.
    if (snooze && prompt) await query(`update ${T} set snoozed_until = $2 where id = $1`, [threadId, snooze]);
  }
  const simulated = outsideChannel && (await channelOf(ctx.agency.id, input.channel as 'sms' | 'email')).mode === 'simulator';
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'message', object: 'conversation', recordId: threadId, summary: `Sent a ${input.channel === 'sms' ? 'text' : input.channel === 'email' ? 'email' : 'secure message'}${sendAt ? ', scheduled to send later' : ''}` });
  if (!blocked) await eventRulesOf(ctx.agency.id, threadId, 'sent').catch(logFailure('A rule after sending'));
  return { outcome: outsideChannel ? (sendAt ? 'held' : 'queued') : 'sent', message, reasons, checks: built.decision.checks, outside: built.outside, sendAt, undoUntil, simulated, missing, usedFallbackLanguage, prompt, noNotice };
}

/** How to tell the person that a secure message waits: a text if they agreed to texts, else an email. Nothing when they were told in the last day and have not opened the app since. */
async function noticeChannel(agency: AgencyRow, thread: ThreadRow, participant: ParticipantRow, person: Person | null, messageId: string, at: Date, sensitive: boolean): Promise<{ channel: 'sms' | 'email' | null; reasons: string[] }> {
  const told = await query(
    `select 1 from msg_message n where n.thread_id = $1 and n.recipient_participant_id = $2 and n.channel in ('sms', 'email') and n.purpose in ('secure_prompt', 'sensitive') and n.status not in ('blocked', 'failed', 'cancelled') and n.created_at > $4
        and exists (select 1 from msg_message m where m.thread_id = $1 and m.recipient_participant_id = $2 and m.channel = 'secure' and m.direction = 'out' and m.read_at is null and m.id <> $3 and m.created_at <= n.created_at) limit 1`,
    [thread.id, participant.id, messageId, new Date(at.getTime() - 86_400_000)]);
  if (told.length) return { channel: null, reasons: [] };
  const reasons: string[] = [];
  for (const channel of ['sms', 'email'] as const) {
    const { decision, connectionReason } = await decide(agency, { person, participant, channel, purpose: sensitive ? 'sensitive' : 'secure_prompt', body: 'You have a new secure message', fromApprovedTemplate: false, at, notice: 'message' });
    if (decision.outcome !== 'block' && !connectionReason) return { channel, reasons: [] };
    reasons.push(...decision.checks.filter((c) => !c.passed && c.effect === 'block').map((c) => c.message!), ...(connectionReason ? [connectionReason] : []));
  }
  return { channel: null, reasons: [...new Set(reasons)] };
}

/** Cancels a message that is still waiting (scheduled, or held for quiet hours). */
export async function cancelMessage(ctx: Ctx, messageId: string): Promise<void> {
  const [message] = await query<MessageRow>(`select * from msg_message where id = $1 and agency_id = $2`, [messageId, ctx.agency.id]);
  if (!message) throw notFound('Message');
  await threadFor(ctx, message.thread_id, 'edit');
  if (!['scheduled', 'queued'].includes(message.status) || !message.outbox_id) throw badRequest('This message was already sent or stopped.');
  const changed = await query(`update outbox_message set status = 'cancelled' where id = $1 and status = 'queued' returning id`, [message.outbox_id]);
  if (!changed.length) throw badRequest('This message was already sent.');
  await query(`update msg_message set status = 'cancelled' where id = $1`, [messageId]);
  await putBack(message);
}

/** The conversation as it stood before a message that never left, unless something happened in it since. */
async function putBack(message: MessageRow): Promise<void> {
  const b = message.meta.before as Record<string, unknown> | undefined; if (!b) return;
  const later = await query(`select 1 from msg_message where thread_id = $1 and id <> $2 and created_at > $3 and direction <> 'internal' and status not in ('cancelled', 'blocked') and deleted_at is null limit 1`, [message.thread_id, message.id, message.created_at]);
  if (later.length) return;
  await query(`update ${T} set status = $2, waiting_since = $3, first_responded_at = $4, snoozed_until = $5, closed_at = $6, last_message_at = $7, last_preview = $8, channel = $9, escalated_at = $10 where id = $1`,
    [message.thread_id, b.status, b.waiting_since ?? null, b.first_responded_at ?? null, b.snoozed_until ?? null, b.closed_at ?? null, b.last_message_at ?? null, b.last_preview ?? null, b.channel ?? null, b.escalated_at ?? null]);
}

/** Takes a message back before it leaves, to change it: the words, copies and files come back to the person, and no trace of an unsent message stays in the conversation. */
export async function takeBack(ctx: Ctx, messageId: string) {
  await cancelMessage(ctx, messageId);
  const [m] = await query<MessageRow>(`update msg_message set deleted_at = $2 where id = $1 returning *`, [messageId, now()]);
  await query(`update ${T} set message_count = greatest(coalesce(message_count, 1) - 1, 0) where id = $1`, [m!.thread_id]);
  return { threadId: m!.thread_id, content: { channel: m!.channel, participantId: m!.recipient_participant_id, body: m!.body, doc: m!.doc, subject: m!.subject, cc: m!.cc, bcc: m!.bcc, purpose: m!.purpose, attachments: m!.attachments, templateId: m!.template_id, urgentReason: m!.urgent_reason } };
}

/** Moves a waiting message to another time, or sends it now. A message held for quiet hours is held again by the rules when it tries to leave. */
export async function reschedule(ctx: Ctx, messageId: string, to: string | null): Promise<{ sendAt: Date | null; why: string | null }> {
  const [message] = await query<MessageRow>(`select * from msg_message where id = $1 and agency_id = $2 and deleted_at is null`, [messageId, ctx.agency.id]); if (!message) throw notFound('Message');
  await threadFor(ctx, message.thread_id, 'edit'); const at = now(); let when = to ? new Date(to) : at;
  if (Number.isNaN(when.getTime()) || (to && when <= at)) throw badRequest('Choose a time in the future.');
  const them = to ? (await participantsOf(message.thread_id)).find((p) => p.id === message.recipient_participant_id) : null;
  const planned = to && !message.urgent_reason ? leavesAt(ctx.agency, them?.ref_object && them.ref_id ? await loadPerson(ctx.agency.id, them.ref_object, them.ref_id) : null, when) : null; if (planned) when = planned.at;
  const moved = message.outbox_id && ['scheduled', 'queued'].includes(message.status) ? await query(`update outbox_message set scheduled_at = $2, next_attempt_at = $2 where id = $1 and status = 'queued' returning id`, [message.outbox_id, when]) : [];
  if (!moved.length) throw badRequest('This message was already sent or stopped.');
  await query(`update msg_message set status = $2, scheduled_at = $3, reasons = '[]', meta = meta || '{"held_for_quiet_hours": false}'::jsonb where id = $1`, [messageId, to ? 'scheduled' : 'queued', to ? when : null]);
  return { sendAt: to ? when : null, why: planned?.why ?? null };
}

// ---------- Changing a conversation ----------

export interface ThreadPatch { status?: 'open' | 'pending' | 'closed'; assigneeId?: string | null; queueId?: string | null; priority?: string; tags?: string[]; addTags?: string[]; removeTags?: string[]; snoozedUntil?: string | null; subject?: string; category?: string | null; spam?: boolean; trash?: boolean; /** With spam: later messages from this sender go there too. */ blockSender?: boolean; sensitive?: boolean; repliesOff?: boolean; /** The one episode it is about. */ episodeId?: string | null; /** The agency's own fields. */ custom?: Record<string, unknown> }

/** A conversation of somebody who may be in danger is not put away, whichever way it is asked. */
async function refuseInDanger(ctx: Ctx, id: string): Promise<void> {
  if ((await query(`select 1 where $2::uuid in ${crisisThreadsSql()}`, [ctx.agency.id, id]))[0]) throw badRequest('Someone here may be in danger. First write down what was done, or mark it as a false alarm.');
}
const snoozedWords = (ctx: Ctx, until: Date): string => `${ctx.user.name} snoozed this until ${new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(until)}.`;

export async function updateThread(ctx: Ctx, id: string, patch: ThreadPatch): Promise<void> {
  const thread = await threadFor(ctx, id, 'edit');
  const at = now();
  const actor = { id: ctx.user.id, name: ctx.user.name };
  if (patch.assigneeId !== undefined && patch.assigneeId !== thread.assignee_id) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'conversation', recordId: id, summary: patch.assigneeId ? 'Changed who the conversation is assigned to' : 'Unassigned the conversation' });
  if (patch.status === 'closed' || patch.snoozedUntil || patch.spam || patch.trash) await refuseInDanger(ctx, id);
  if (patch.spam !== undefined || patch.trash !== undefined || patch.blockSender) await moveFolder(ctx, thread, patch);
  const sets: string[] = []; const params: unknown[] = [id];
  let addedTags: string[] = []; const after: Array<() => Promise<void>> = [];
  const set = (column: string, value: unknown) => { params.push(value); sets.push(`${column} = $${params.length}`); };
  if (patch.status && patch.status !== thread.status) {
    set('status', patch.status); set('closed_at', patch.status === 'closed' ? at : null);
    if (patch.status === 'closed') { set('waiting_since', null); set('snoozed_until', null); set('escalated_at', null); }
    await addEvent(ctx.agency.id, id, `${ctx.user.name} ${patch.status === 'closed' ? 'closed this conversation' : patch.status === 'pending' ? 'marked this as waiting for a reply' : 'reopened this conversation'}.`, actor);
  }
  if (patch.priority && patch.priority !== thread.priority) { set('priority', patch.priority); await addEvent(ctx.agency.id, id, `${ctx.user.name} set the priority to ${patch.priority}.`, actor); if (patch.priority === 'urgent' && thread.assignee_id && thread.assignee_id !== ctx.user.id) await notify(ctx.agency.id, thread.assignee_id, { event: 'message.urgent', kind: 'message', urgent: true, title: 'A conversation of yours is marked urgent', link: `/inbox?c=${id}` }); }
  if (patch.subject !== undefined && patch.subject.trim() && patch.subject.trim() !== thread.subject) set('subject', patch.subject.trim().slice(0, 200));
  if (patch.category !== undefined) set('category', patch.category);
  if (patch.sensitive === false && (await query(`select 1 from msg_thread_link where thread_id = $1 and keeps_sensitive`, [id]))[0]) throw badRequest(`This conversation stays sensitive. ${KEPT_SENSITIVE}`);
  if (patch.sensitive !== undefined && patch.sensitive !== Boolean(thread.sensitive)) { set('sensitive', patch.sensitive); await addEvent(ctx.agency.id, id, `${ctx.user.name} ${patch.sensitive ? 'marked this conversation as sensitive' : 'removed the sensitive mark'}.`, actor); }
  if (patch.repliesOff !== undefined) set('replies_off', patch.repliesOff);
  if (patch.tags || patch.addTags || patch.removeTags) {
    const clean = (list: string[] | undefined) => (list ?? []).map((t) => t.trim()).filter(Boolean).map((t) => t.slice(0, 40));
    let tags = patch.tags ? clean(patch.tags) : [...(thread.tags ?? [])];
    tags = [...new Set([...tags, ...clean(patch.addTags)])].filter((t) => !clean(patch.removeTags).includes(t));
    set('tags', tags); addedTags = tags.filter((x) => !(thread.tags ?? []).includes(x));
  }
  if (patch.snoozedUntil !== undefined) {
    const until = patch.snoozedUntil ? new Date(patch.snoozedUntil) : null;
    if (until && (Number.isNaN(until.getTime()) || until <= at)) throw badRequest('Choose a time in the future.');
    set('snoozed_until', until);
    await addEvent(ctx.agency.id, id, until ? snoozedWords(ctx, until) : `${ctx.user.name} ended the snooze.`, actor);
  }
  if (addedTags.length) after.push(() => eventRulesOf(ctx.agency.id, id, 'tagged', addedTags));
  if (patch.assigneeId || patch.queueId) after.push(() => eventRulesOf(ctx.agency.id, id, 'assigned'));
  if (patch.custom) {
    // The agency's own fields go through the engine, which checks each value and keeps the history.
    const own = new Set((await objectFor(ctx, 'conversation')).fields.filter((f) => f.custom && !f.readOnly).map((f) => f.key)); const values = Object.fromEntries(Object.entries(patch.custom).filter(([k]) => own.has(k)));
    if (Object.keys(values).length) await updateRecord(ctx, 'conversation', id, values, { system: true });
  }
  if (patch.episodeId !== undefined && patch.episodeId !== (thread.episode_id ?? null)) {
    if (patch.episodeId) await linkThread(ctx, id, 'episode', patch.episodeId);
    if (thread.episode_id) await unlinkThread(ctx, id, 'episode', thread.episode_id);
    if (patch.episodeId) await (await import('./calls.js')).moveCalls(ctx, id, patch.episodeId);
  }
  if (sets.length) { set('updated_at', at); set('updated_by', ctx.user.id); await query(`update ${T} set ${sets.join(', ')} where id = $1`, params); }
  if (patch.assigneeId !== undefined || patch.queueId !== undefined) {
    if (patch.assigneeId) { const ok = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, patch.assigneeId]); if (!ok.length) throw badRequest('Choose someone on your team.'); if (patch.assigneeId !== thread.assignee_id) await assertMayJoin(ctx.agency.id, patch.assigneeId, thread.member_id); }
    if (patch.queueId) { const ok = await query(`select 1 from o_message_queue where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, patch.queueId]); if (!ok.length) throw badRequest('Choose a team inbox.'); }
    if (patch.queueId !== undefined && patch.queueId !== thread.queue_id) await assertInboxes(ctx, [thread.queue_id, patch.queueId]);
    await assignThread(ctx.agency.id, thread, { ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}), ...(patch.queueId !== undefined ? { queueId: patch.queueId } : {}) }, actor);
    await refreshDue(ctx.agency.id, id);
  }
  for (const run of after) await run().catch(logFailure('A rule after a change'));
}

const eventRulesOf = async (agencyId: string, id: string, trigger: 'sent' | 'assigned' | 'tagged', added: string[] = []) => (await import('./rules-run.js')).eventRules(agencyId, id, trigger, added);

export async function bulkUpdate(ctx: Ctx, ids: string[], patch: ThreadPatch & { read?: boolean }): Promise<{ changed: number; failed: Array<{ id: string; message: string }> }> {
  let changed = 0; const failed: Array<{ id: string; message: string }> = [];
  for (const id of ids) {
    try {
      const { read, ...rest } = patch;
      if (Object.keys(rest).length) await updateThread(ctx, id, rest);
      if (read !== undefined) await markRead(ctx, id, read);
      changed += 1;
    } catch (error) { failed.push({ id, message: error instanceof Error ? error.message : 'Could not change this conversation.' }); }
  }
  return { changed, failed };
}

const KEPT_SENSITIVE = 'It is linked to a restricted episode (sensitive, substance use treatment or minor consent).';

/** The episode of a conversation and the privacy level its links force, as fields of its own for lists, reports and exports. The links decide; nothing else writes these two (COMM-001). */
async function copyLinks(threadId: string, q: typeof query = query): Promise<void> {
  await q(`update ${T} t set episode_id = (select l.record_id from msg_thread_link l where l.thread_id = t.id and l.object = 'episode' order by l.keeps_sensitive desc, l.created_at desc limit 1),
      forced_level = case when exists (select 1 from msg_thread_link l where l.thread_id = t.id and l.keeps_sensitive) then 'sensitive' end where t.id = $1`, [threadId]);
}
/** Conversations linked to an episode before the field existed. Finds nothing to do from then on. */
export async function fillLinkCopies(): Promise<number> {
  const rows = await openTags('messages', () => query<{ id: string }>(`select t.id from ${T} t where t.episode_id is null and exists (select 1 from msg_thread_link l join o_episode e on e.id = l.record_id where l.thread_id = t.id and l.object = 'episode')`));
  for (const r of rows) await openTags('messages', () => copyLinks(r.id));
  return rows.length;
}

/** When a message planned for a time would really leave: that time, or the end of the quiet hours it falls in (COMM-170). */
function leavesAt(agency: AgencyRow, person: Person | null, when: Date): { at: Date; why: string | null } {
  const s = messagingSettings(agency); const zone = person?.timeZone && validTimeZone(person.timeZone) ? person.timeZone : agency.timezone;
  const quiet = quietHours(when, zone, person?.quietStart ?? s.quietStart, person?.quietEnd ?? s.quietEnd);
  return quiet.quiet ? { at: quiet.allowedAt, why: `The time you chose is in this person’s quiet hours (${formatClock(quiet.startMinutes!)} to ${formatClock(quiet.endMinutes!)}).` } : { at: when, why: null };
}

async function keepSensitive(ctx: Ctx, threadId: string, episodeId: string, already: boolean | null): Promise<void> {
  await query(`update msg_thread_link set keeps_sensitive = true where thread_id = $1 and object = 'episode' and record_id = $2`, [threadId, episodeId]);
  if (already) return;
  await query(`update ${T} set sensitive = true where id = $1`, [threadId]);
  await addEvent(ctx.agency.id, threadId, `This conversation is now sensitive. ${KEPT_SENSITIVE}`, null);
}

/** An episode tagged sensitive, or in a substance use treatment program, makes every conversation about it sensitive. */
async function restrictedEpisode(ctx: Ctx, object: string, recordId: string): Promise<boolean> {
  if (object !== 'episode') return false;
  const episode = await getRecord(ctx, 'episode', recordId, { audit: false });
  if (Array.isArray(episode.sensitive_tags) && episode.sensitive_tags.length) return true;
  return Boolean((await query(`select 1 from o_program where id = $1 and agency_id = $2 and part2_program`, [episode.program_id ?? null, ctx.agency.id]))[0]);
}

export async function linkThread(ctx: Ctx, id: string, object: string, recordId: string): Promise<void> {
  const thread = await threadFor(ctx, id, 'edit');
  const had = ((thread as { sensitive_tags?: string[] | null }).sensitive_tags) ?? []; const tags = await tagsOfLinked(ctx, object, recordId, thread.member_id);
  if (tags.some((t) => !had.includes(t))) await closeWithLinked(ctx, id, [...new Set([...had, ...tags])]);
  const name = await linkName(ctx, object, recordId);
  const restricted = await restrictedEpisode(ctx, object, recordId);
  await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (thread_id, object, record_id) do update set name = excluded.name`, [ctx.agency.id, id, object, recordId, name, ctx.user.id, now()]);
  if (restricted) await keepSensitive(ctx, id, recordId, thread.sensitive);
  if (object === 'episode') await copyLinks(id);
  // What is about a member belongs to the member's record, no longer to one person's own inbox (COMM-276).
  if (object === 'member' && !thread.member_id) await query(`update ${T} set member_id = $2, private_to = null where id = $1`, [id, recordId]);
  if (!thread.linked_id) await query(`update ${T} set linked_object = $2, linked_id = $3, linked_name = $4 where id = $1`, [id, object, recordId, name]);
  // Linking an unmatched number or address to a person makes them the person the conversation is with.
  if (PERSON_OBJECTS.includes(object as never)) {
    const participants = await participantsOf(id);
    const unknown = participants.find((p) => p.kind === 'unknown');
    const hasPerson = participants.some((p) => p.kind !== 'staff' && p.kind !== 'unknown');
    if (unknown && !hasPerson) {
      const person = await loadPerson(ctx.agency.id, object, recordId);
      if (person) await query(`update msg_participant set kind = $2, ref_object = $3, ref_id = $4, name = $5, about_member_id = $6, is_primary = true, phone = coalesce(phone, $7), email = coalesce(email, $8) where id = $1`,
        [unknown.id, kindOf(object), object, recordId, person.name, person.memberId, person.phone, person.email]);
      await query(`update ${T} set external_address = null, tags = array_remove(tags, 'unmatched') where id = $1`, [id]);
    } else if (!hasPerson) await addParticipant(ctx.agency.id, id, { object, id: recordId }, { primary: true });
  }
  await addEvent(ctx.agency.id, id, `${ctx.user.name} linked this to ${getObject(object)?.label.toLowerCase() ?? 'a record'} ${name}.`, { id: ctx.user.id, name: ctx.user.name });
}

export async function unlinkThread(ctx: Ctx, id: string, object: string, recordId: string): Promise<void> {
  const thread = await threadFor(ctx, id, 'edit');
  await query(`delete from msg_thread_link where thread_id = $1 and object = $2 and record_id = $3`, [id, object, recordId]);
  if (object === 'episode') await copyLinks(id);
  if (thread.linked_object === object && thread.linked_id === recordId) await query(`update ${T} set linked_object = null, linked_id = null, linked_name = null where id = $1`, [id]);
  await addEvent(ctx.agency.id, id, `${ctx.user.name} removed a link to ${an(getObject(object)?.label.toLowerCase() ?? 'record')}.`, { id: ctx.user.id, name: ctx.user.name });
}

/** Moves every message, person and link from the other conversations into the target; the others close and point to it. */
export async function mergeThreads(ctx: Ctx, targetId: string, sourceIds: string[]): Promise<void> {
  const target = await threadFor(ctx, targetId, 'edit');
  const sources: ThreadRow[] = [];
  for (const id of [...new Set(sourceIds)].filter((s) => s !== targetId)) sources.push(await threadFor(ctx, id, 'edit'));
  if (!sources.length) throw badRequest('Choose at least one other conversation to merge.');
  if (sources.some((s) => s.member_id && target.member_id && s.member_id !== target.member_id)) throw badRequest('These conversations are about different members, so they cannot be merged.');
  // One conversation has one set of readers.
  const kinds = await query<{ t: string }>(`select distinct coalesce(array_to_string(sensitive_tags, ','), '') as t from ${T} where id = any($1::uuid[])`, [[targetId, ...sources.map((s) => s.id)]]);
  if (kinds.length > 1) throw badRequest('These conversations can’t be merged because they have different readers.');
  const at = now();
  await transaction(async (q) => {
    for (const source of sources) {
      await q(`update msg_message set thread_id = $2 where thread_id = $1`, [source.id, targetId]);
      // A message stays addressed to its reader: their row in the kept conversation takes over.
      await q(`update msg_message m set recipient_participant_id = k.id from msg_participant p join msg_participant k on k.thread_id = $2 and k.ref_id = p.ref_id and k.ref_object = p.ref_object where p.thread_id = $1 and m.recipient_participant_id = p.id`, [source.id, targetId]);
      await q(`delete from msg_participant p where p.thread_id = $1 and exists (select 1 from msg_participant k where k.thread_id = $2 and ((k.user_id is not null and k.user_id = p.user_id) or (k.ref_id is not null and k.ref_id = p.ref_id and k.ref_object = p.ref_object)))`, [source.id, targetId]);
      await q(`update msg_participant set thread_id = $2, is_primary = false where thread_id = $1`, [source.id, targetId]);
      await q(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at, keeps_sensitive) select agency_id, $2, object, record_id, name, created_by, created_at, keeps_sensitive from msg_thread_link where thread_id = $1
        on conflict (thread_id, object, record_id) do update set keeps_sensitive = msg_thread_link.keeps_sensitive or excluded.keeps_sensitive`, [source.id, targetId]);
      await q(`update ${T} set merged_into_id = $2, status = 'closed', closed_at = $3, updated_at = $3 where id = $1`, [source.id, targetId, at]);
      await addEvent(ctx.agency.id, targetId, `${ctx.user.name} merged “${source.subject}” into this conversation.`, { id: ctx.user.id, name: ctx.user.name }, q);
    }
    await q(
      `update ${T} t set message_count = s.n, last_message_at = s.last_at, last_inbound_at = s.last_in, member_id = coalesce(t.member_id, $2), tags = (select array(select distinct unnest(coalesce(t.tags, '{}') || $3::text[]))), updated_at = $4
         from (select count(*)::int as n, max(created_at) filter (where direction <> 'internal') as last_at, max(created_at) filter (where direction = 'in') as last_in from msg_message where thread_id = $1) s where t.id = $1`,
      [targetId, sources.find((s) => s.member_id)?.member_id ?? null, sources.flatMap((s) => s.tags ?? []), at]);
    // A sensitive conversation stays sensitive in the one that takes it in, with its preview hidden.
    if (sources.some((s) => s.sensitive)) await q(`update ${T} set sensitive = true where id = $1`, [targetId]);
    await copyLinks(targetId, q);
  });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'merge', object: 'conversation', recordId: targetId, recordLabel: target.subject, summary: `Merged ${sources.length} conversation${sources.length === 1 ? '' : 's'} into this one`, ip: ctx.ip });
}

export async function convertToTask(ctx: Ctx, threadId: string, input: { messageId?: string | null; subject?: string; type?: string | null; dueDate?: string | null; assigneeId?: string | null; priority?: string | null }) {
  const thread = await threadFor(ctx, threadId, 'edit');
  const message = input.messageId ? (await query<MessageRow>(`select * from msg_message where id = $1 and thread_id = $2`, [input.messageId, threadId]))[0] : null;
  const links = await query<{ object: string; record_id: string }>(`select object, record_id from msg_thread_link where thread_id = $1`, [threadId]);
  const linkOf = (object: string) => links.find((l) => l.object === object)?.record_id ?? (thread.linked_object === object ? thread.linked_id : null);
  // A task is read more widely than a tagged conversation, so none of its words go with it.
  const tagged = Boolean((thread as { sensitive_tags?: string[] | null }).sensitive_tags?.length);
  const named = input.subject?.trim();
  const task = await createRecord(ctx, 'task', {
    subject: (tagged && (!named || named.includes(thread.subject)) ? 'Follow up on a restricted conversation' : named || `Follow up: ${thread.subject}`).slice(0, 200), type: input.type ?? 'follow_up', status: 'open', priority: input.priority ?? thread.priority ?? 'normal', due_date: input.dueDate ?? null,
    assignee_id: input.assigneeId ?? ctx.user.id, member_id: thread.member_id, lead_id: linkOf('lead'), organization_id: linkOf('organization'), contact_id: linkOf('contact'), referral_id: linkOf('referral'),
    description_rich: taskLines([message && !tagged ? [message.author_name ? `Message from ${message.author_name}` : 'Message', plainMentions(message.body).slice(0, 2000)] : null, { open: 'Open conversation', to: `/inbox?c=${threadId}` }]),
  });
  await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at) values ($1,$2,'task',$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, threadId, task.id, String(task.subject), ctx.user.id, now()]);
  await addEvent(ctx.agency.id, threadId, `${ctx.user.name} created a task: ${String(task.subject)}.`, { id: ctx.user.id, name: ctx.user.name });
  return task;
}

/** A to-do for the member, made from what they wrote. It shows on the member website; the conversation says who asked for what. */
export async function todoFromThread(ctx: Ctx, threadId: string, input: { kind: string; title: string; question?: string | null; detail?: string | null; due_on?: string | null }) {
  const thread = await threadFor(ctx, threadId, 'edit');
  if (!thread.member_id) throw badRequest('Link this conversation to a member first.');
  await getRecord(ctx, 'member', thread.member_id);
  if (!ctx.can('member.edit')) throw forbidden('Your role cannot ask a member for something.');
  // A to-do is read by more people than a tagged conversation, helpers of the member among them.
  if ((thread as { sensitive_tags?: string[] | null }).sensitive_tags?.length) throw badRequest('This conversation is restricted. Ask the member in the conversation instead.');
  const { createTodo } = await import('../portal/service.js');
  refusePastDue(ctx, (input as { due_on?: string | null }).due_on);
  const made = await createTodo(ctx, thread.member_id, input);
  await addEvent(ctx.agency.id, threadId, `${ctx.user.name} asked the member on the member website: ${input.title.trim()}.`, { id: ctx.user.id, name: ctx.user.name });
  return made;
}

/** A text or email that did not arrive becomes a call: one task for each message, with what to know before dialing. */
export async function callAboutMessage(ctx: Ctx, messageId: string, why?: string | null, /** It went out, and nobody answered. */ sentToo = false): Promise<{ task_id: string }> {
  const [m] = await query<MessageRow>(`select * from msg_message where id = $1 and agency_id = $2 and direction = 'out' and deleted_at is null`, [messageId, ctx.agency.id]); if (!m) throw notFound('Message'); if (!(sentToo ? ['failed', 'blocked', 'sent', 'delivered'] : ['failed', 'blocked']).includes(m.status)) throw badRequest('The message wasn’t stopped, so no follow-up is needed.');
  const thread = await threadFor(ctx, m.thread_id, 'edit'); const to = m.recipient_participant_id ? (await query<ParticipantRow>(`select * from msg_participant where id = $1`, [m.recipient_participant_id]))[0] ?? null : null;
  const member = to?.kind === 'member' ? to.ref_id : null; const key = `call_message:${m.id}`;
  // A restricted conversation gives no name in the subject of its task.
  const restricted = Boolean(thread.sensitive || (thread as { sensitive_tags?: string[] | null }).sensitive_tags?.length);
  const name = restricted ? null : member ? await memberName(ctx.agency.id, member) : to?.name ?? null;
  const what = m.channel === 'sms' ? 'text' : m.channel === 'email' ? 'email' : 'message';
  // A message the rules stopped never left; one the carrier could not hand over did.
  const stopped = m.status === 'blocked';
  const facts: Line[] = member ? await callFacts(ctx.agency.id, member) : [['Phone', to?.phone ? phoneWords(to.phone) : 'Not on file']];
  await createTask(ctx, { subject: `Call${name ? ` ${name}` : ''}: ${sentToo && m.status !== 'failed' ? `no answer to urgent ${what}` : `${what} not ${stopped ? 'sent' : 'delivered'}`}`, lines: [why ? ['Urgent', why] : null, m.reasons?.length ? [stopped ? 'Why it wasn’t sent' : 'Delivery error', m.reasons[0] ?? ''] : null, ...facts, { open: 'Open conversation', to: `/inbox?c=${thread.id}` }],
    member_id: thread.member_id, assignee_id: thread.assignee_id ?? ctx.user.id, due_date: dayIn(ctx.agency.timezone, now()), type: 'call', priority: why ? 'urgent' : 'high', source: 'messaging', source_key: key });
  const [task] = await query<{ id: string; subject: string }>(`select id, subject from o_task where agency_id = $1 and source_key = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, key]);
  await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at) values ($1,$2,'task',$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, thread.id, task!.id, task!.subject, ctx.user.id, now()]);
  await query(`update msg_message set meta = meta || jsonb_build_object('call_task_id', $2::text) where id = $1`, [m.id, task!.id]); await addEvent(ctx.agency.id, thread.id, `${ctx.user.name} created a call task.`, { id: ctx.user.id, name: ctx.user.name }); return { task_id: task!.id };
}

// ---------- Incoming ----------

export interface Inbound { channel: 'sms' | 'email' | 'secure'; from: string; to?: string | null; body: string; subject?: string | null; providerId?: string | null; participantId?: string | null; attachments?: MessageRow['attachments']; simulated?: boolean;
  /** Email: the words with formatting, the earlier messages under them, who else was on it, and what looks wrong about it. */ doc?: RichDoc | null; quoted?: RichDoc | null; cc?: Array<{ name: string | null; address: string }>; warnings?: string[]; images?: number;
  /** The conversation the address or the mail program names, and the team inbox that was written to. */ threadId?: string | null; queueId?: string | null; /** It came to this person's own mailbox: a new conversation with somebody unknown is private to them (COMM-276). */ privateTo?: string | null; /** The provider already answered STOP, START or HELP itself. */ answered?: boolean; /** Sent by a machine, such as an away note. */ automatic?: boolean; senderName?: string | null }
export interface InboundResult { handled: 'stop' | 'start' | 'help' | 'message' | 'duplicate'; threadId: string | null; messageId: string | null; reply: string | null }

async function queueSystemText(agencyId: string, to: string, body: string, kind: string, from: string | null): Promise<void> {
  await query(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, kind, meta, created_at) values ($1,'sms',$2,$2,$3,'queued',$4,$5,$6)`, [agencyId, to, body, kind, JSON.stringify(from ? { from } : {}), now()]);
}

/** How a person said that they want no more messages, when staff write it down for them. */
export const OPT_OUT_METHODS = { voice: 'By phone', in_person: 'In person', app: 'In the member website', writing: 'In writing' } as const;
export type OptOutMethod = keyof typeof OPT_OUT_METHODS;

/**
 * STOP, START and HELP apply to the phone number, so to everyone who shares it. Each is recorded with
 * the people affected. Exactly one confirmation text follows a STOP: ours, or the provider's own (`answered`).
 */
export async function applyKeyword(agency: AgencyRow, address: string, kind: 'stop' | 'start' | 'help', keyword: string, source: string, by: string | null = null, more: { answered?: boolean; from?: string | null; method?: OptOutMethod | null } = {}): Promise<string> {
  const say = (text: string, name: string) => (more.answered ? Promise.resolve() : queueSystemText(agency.id, address, text, name, more.from ?? null));
  const settings = messagingSettings(agency);
  const at = now();
  const people = await peopleOnAddress(agency.id, 'sms', address);
  let reply: string;
  if (kind === 'stop') {
    const fresh = await query(`insert into msg_optout (agency_id, channel, address, opted_out_at, keyword, source) values ($1,'sms',$2,$3,$4,$5) on conflict do nothing returning address`, [agency.id, address, at, keyword, source]);
    reply = stopConfirmation(settings.displayName, settings.startRestores, settings.helpPhone);
    // Texts still waiting for this number are stopped now.
    await openTags('messages', async () => {
      const cancelled = await query<{ id: string }>(`update outbox_message set status = 'blocked', error = 'This phone number opted out of texts.' where agency_id = $1 and channel = 'sms' and coalesce(to_address, "to") = $2 and status = 'queued' returning id`, [agency.id, address]);
      if (cancelled.length) await query(`update msg_message set status = 'blocked', reasons = $2 where outbox_id = any($1::uuid[])`, [cancelled.map((c) => c.id), JSON.stringify(['This phone number opted out of texts.'])]);
    });
    if (fresh.length) await say(reply, 'optout_confirmation');
    if (fresh.length) for (const p of people.filter((x) => x.object === 'member')) {
      const [m] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where id = $1 and agency_id = $2`, [p.id, agency.id]);
      await notify(agency.id, m?.care_manager_id, { event: 'message.optout', kind: 'message', title: 'Someone on your caseload opted out of texts', link: `/o/member/${p.id}` });
    }
  } else if (kind === 'start' && by === null && !settings.startRestores) {
    // Staff ask what the person agrees to and record it: that ends the opt-out (agreements.ts). Nothing is texted to a number that opted out.
    reply = '';
  } else if (kind === 'start') {
    await query(`delete from msg_optout where agency_id = $1 and channel = 'sms' and address = $2`, [agency.id, address]);
    reply = startConfirmation(settings.displayName);
    await say(reply, 'optout_confirmation');
  } else {
    reply = helpReply(settings.displayName, settings.helpPhone);
    await say(reply, 'help_reply');
  }
  await query(`insert into msg_consent_log (agency_id, channel, address, action, keyword, people, honor_by, applied_at, source, created_by, created_at, method) values ($1,'sms',$2,$3,$4,$5,$6,$7,$8,$9,$7,$10)`,
    [agency.id, address, kind, keyword, JSON.stringify(people.map((p) => ({ object: p.object, id: p.id, name: p.name }))), kind === 'stop' ? dayIn(agency.timezone, businessDaysAfter(at, 10)) : null, at, source, by, more.method ?? null]);
  return reply;
}

export const receiveInbound = (agencyId: string, input: Inbound): Promise<InboundResult> => openTags('messages', () => received(agencyId, input));
async function received(agencyId: string, input: Inbound): Promise<InboundResult> {
  const agency = await loadAgency(agencyId);
  if (!agency) throw notFound('Agency');
  const at = now();
  if (input.providerId) {
    const seen = await query(`select 1 from msg_message where agency_id = $1 and meta->>'provider_id' = $2 limit 1`, [agencyId, input.providerId]);
    if (seen.length) return { handled: 'duplicate', threadId: null, messageId: null, reply: null };
  }
  let blocked = false; let thread: ThreadRow | null = null; let participant: ParticipantRow | null = null; let address: string | null = null;
  const body = input.body.trim();

  if (input.channel === 'secure') {
    participant = (await query<ParticipantRow>(`select * from msg_participant where id = $1 and agency_id = $2`, [input.participantId, agencyId]))[0] ?? null;
    if (!participant) throw notFound('Person');
    thread = (await query<ThreadRow>(`select * from ${T} where id = $1`, [participant.thread_id]))[0] ?? null;
  } else {
    address = normalizeAddress(input.channel, input.from);
    if (!address) throw badRequest(input.channel === 'sms' ? 'The sender’s phone number is not a 10-digit US number.' : 'The sender’s email address is missing.');
    if (input.channel === 'sms') {
      const meaning = classifyInbound(body);
      if (meaning.kind === 'stop' || meaning.kind === 'start' || meaning.kind === 'help') {
        const reply = await applyKeyword(agency, address, meaning.kind, meaning.keyword!, input.simulated ? 'simulator' : 'reply', null, { answered: input.answered, from: input.to ?? null });
        const asks = meaning.kind === 'start' && !messagingSettings(agency).startRestores;
        const open = asks ? [] : await query<{ id: string }>(`select t.id from ${T} t join msg_participant p on p.thread_id = t.id where t.agency_id = $1 and p.phone = $2 and t.merged_into_id is null and t.deleted_at is null order by t.last_message_at desc nulls last limit 1`, [agencyId, address]);
        if (open[0] && meaning.kind !== 'help') await addEvent(agencyId, open[0].id, meaning.kind === 'stop' ? `This phone number replied ${meaning.keyword}. Texts to it are stopped for everyone who uses the number.` : `This phone number replied ${meaning.keyword}. Texts to it are allowed again.`, null);
        // START goes to the inbox like any message, so that somebody asks for a new agreement.
        if (!asks) return { handled: meaning.kind, threadId: open[0]?.id ?? null, messageId: null, reply };
      }
    }
    const column = input.channel === 'sms' ? 'p.phone' : 'lower(p.email)';
    const named = input.threadId ? (await query<ThreadRow>(`select * from ${T} where id = $1 and agency_id = $2 and deleted_at is null`, [input.threadId, agencyId]))[0] ?? null : null;
    const kept = named?.merged_into_id ? (await query<ThreadRow>(`select * from ${T} where id = $1 and deleted_at is null`, [named.merged_into_id]))[0] ?? null : named;
    const recent = kept ? [] : await query<ThreadRow & { p_id: string; p_kind: string }>(
      `select t.*, p.id as p_id, p.kind as p_kind from ${T} t join msg_participant p on p.thread_id = t.id and p.kind <> 'staff'
        where t.trashed_at is null and t.agency_id = $1 and ${column} = $2 and (case when $4::text is null then t.private_to is null else t.private_to = $4 or t.member_id is not null end) and t.merged_into_id is null and t.deleted_at is null and (t.status <> 'closed' or t.closed_at > $3) order by t.last_message_at desc nulls last limit 20`,
      [agencyId, address, new Date(at.getTime() - 14 * 86400_000), input.privateTo ?? null]);
    const people = await peopleOnAddress(agencyId, input.channel, address); blocked = await isBlocked(agencyId, input.channel, address, people);
    // A text belongs to the latest conversation of its number. An email belongs to the one with its subject: two subjects are two conversations.
    const subjectOf = input.channel === 'email' ? baseSubject(input.subject) : ''; 
    // Several people share this phone: nobody's conversation gets the text by itself. It goes to the one of the shared phone, also after staff said who writes there.
    let match = subjectOf ? null : (people.length > 1 ? recent.find((r) => r.p_kind === 'unknown' || (r.tags ?? []).includes('shared phone')) : recent[0]) ?? null;
    if (subjectOf) for (const r of recent) { if (baseSubject(r.subject) === subjectOf || (await query<{ subject: string }>(`select distinct subject from msg_message where thread_id = $1 and channel = 'email' and subject is not null`, [r.id])).some((m) => baseSubject(m.subject) === subjectOf)) { match = r; break; } }
    if (kept) {
      thread = kept; const everyone = await participantsOf(kept.id);
      participant = everyone.find((p) => p.kind !== 'staff' && p.email?.toLowerCase() === address) ?? (people.length === 1 ? await addParticipant(agencyId, kept.id, { object: people[0]!.object, id: people[0]!.id }) : await addParticipant(agencyId, kept.id, { address, name: input.senderName ?? undefined }));
    } else if (match) {
      thread = match;
      participant = (await query<ParticipantRow>(`select * from msg_participant where id = $1`, [match.p_id]))[0] ?? null;
    } else {
      const one = people.length === 1 ? people[0]! : null;
      const pretty = input.channel === 'sms' ? address.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : input.senderName ?? address;
      const subject = input.subject?.trim() || (one ? `${input.channel === 'sms' ? 'Text' : 'Email'} from ${one.name}` : people.length > 1 ? `${input.channel === 'sms' ? 'Text' : 'Email'} from a shared ${input.channel === 'sms' ? 'phone' : 'address'} ${pretty}` : `${input.channel === 'sms' ? 'Text' : 'Email'} from ${pretty}`);
      const [created] = await query<ThreadRow>(
        `insert into ${T} (agency_id, subject, status, priority, member_id, linked_object, linked_id, linked_name, external_address, message_count, tags, created_at, updated_at, queue_id, private_to, assignee_id, owner_id)
         values ($1,$2,'open','normal',$3,$4,$5,$6,$7,0,$8,$9,$9,$10,$11,$12,$12) returning *`,
        [agencyId, subject.slice(0, 200), one?.member_id ?? null, one && one.object !== 'member' ? one.object : null, one && one.object !== 'member' ? one.id : null, one && one.object !== 'member' ? one.name : null, one ? null : address,
          one ? [] : [people.length > 1 ? 'shared phone' : 'unmatched'], at, input.queueId ?? null, one ? null : input.privateTo ?? null, input.privateTo ?? null]);
      thread = created!;
      participant = one ? await addParticipant(agencyId, thread.id, { object: one.object, id: one.id }, { primary: true }) : await addParticipant(agencyId, thread.id, { address, name: people.length > 1 ? 'Shared phone, sender not identified' : pretty }, { primary: true });
      if (one) await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [agencyId, thread.id, one.object, one.id, one.name, at]);
    }
  }
  if (!thread || !participant) throw notFound('Conversation');

  const meaning = input.channel === 'sms' ? classifyInbound(body) : { kind: 'message' as const, keyword: null };
  const [message] = await query<{ id: string }>(
    `insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_ref_id, author_name, from_address, to_address, subject, body, status, attachments, meta, created_at, sent_at, cc, doc, quoted)
     values ($1,$2,'in',$3,$4,$5,$6,$7,$8,$9,$10,'received',$11,$12,$13,$13,$14,$15,$16) returning id`,
    [agencyId, thread.id, input.channel, participant.kind, participant.ref_id, participant.name, address, input.to ?? null, input.subject ?? null, body, JSON.stringify(input.attachments ?? []),
      JSON.stringify({ provider_id: input.providerId ?? null, simulated: input.simulated === true, keyword: meaning.kind === 'confirm' || meaning.kind === 'change' ? meaning.kind : null,
        ...(input.warnings?.length ? { warnings: input.warnings } : {}), ...(input.images ? { images: input.images } : {}), ...(input.automatic ? { automatic: true } : {}) }), at, JSON.stringify(input.cc ?? []), input.doc ? JSON.stringify(input.doc) : null, input.quoted ? JSON.stringify(input.quoted) : null]);
  if (input.attachments?.length) await query(`update attachment set record_id = $1 where agency_id = $2 and id = any($3::uuid[]) and record_id is null`, [thread.id, agencyId, input.attachments.map((f) => f.id)]);
  await touchThread(thread.id, { direction: 'in', channel: input.channel, body: body || (input.attachments?.length ? input.attachments.map((f) => f.name).join(', ') : ''), at });
  // Whether somebody may be in danger is checked for whoever writes, also from a blocked address (modules/crisis).
  const listen = async () => { if (input.automatic) return; const { heard } = await import('../crisis/crisis.js'); const [now_] = await query<{ assignee_id: string | null }>(`select assignee_id from ${T} where id = $1`, [thread!.id]);
    await heard(agencyId, { memberId: participant!.ref_object === 'member' ? participant!.ref_id : thread!.member_id, name: participant!.name, phone: input.channel === 'sms' ? address : participant!.phone, email: input.channel === 'email' ? address : participant!.email, where: input.channel === 'sms' ? 'Text' : input.channel === 'email' ? 'Email' : 'Message on the member website',
      threadId: thread!.id, messageId: message!.id, channel: input.channel, staffId: now_?.assignee_id ?? null }, input.channel === 'email' && input.subject ? `${input.subject}\n${body}` : body).catch(logFailure('Safety check of a message')); };
  // A blocked sender lands in spam: no owner, no alert, no reply target.
  if (blocked) { await query(`update ${T} set spam_at = coalesce(spam_at, $2), last_inbound_at = $2 where id = $1`, [thread.id, at]); await listen(); return { handled: 'message', threadId: thread.id, messageId: message!.id, reply: null }; }
  // An away note answers nobody and asks for nothing: it is kept, and the conversation stands as it was.
  if (input.automatic) return { handled: 'message', threadId: thread.id, messageId: message!.id, reply: null };
  await query(`update ${T} set status = 'open', closed_at = null, snoozed_until = null, trashed_at = null, last_inbound_at = $2, waiting_since = coalesce(waiting_since, $2) where id = $1`, [thread.id, at]);
  // A reply means the person has read what was sent before it.
  await query(`update msg_participant set last_read_at = $2 where id = $1`, [participant.id, at]);
  await refreshDue(agencyId, thread.id);

  const person = participant.ref_object && participant.ref_id ? await loadPerson(agencyId, participant.ref_object, participant.ref_id) : null;
  if (!thread.assignee_id) await autoAssign(agencyId, thread, { channel: input.channel, body, language: person?.language, careManagerId: person?.careManagerId, from: address, person });
  else {
    const away = isAway((await userSetting(agencyId, thread.assignee_id)).out_of_office, at);
    if (away) await awayReply(agencyId, thread, input.channel, person).catch(logFailure('Automatic reply while away'));
    if (away) await assignThread(agencyId, thread, { assigneeId: thread.assignee_id }, null, 'new reply while away');
    else await notify(agencyId, thread.assignee_id, { event: 'message.reply', kind: 'message', title: `New ${input.channel === 'sms' ? 'text' : input.channel === 'email' ? 'email' : 'secure message'} in your conversation`, link: `/inbox?c=${thread.id}` });
  }
  const followers = await query<{ user_id: string }>(`select user_id from msg_participant where thread_id = $1 and kind = 'staff' and follower = true and user_id is not null and user_id <> coalesce($2, '')`, [thread.id, thread.assignee_id]);
  await notifyMany(agencyId, followers.map((f) => f.user_id), { event: 'message.reply', kind: 'message', title: 'New reply in a conversation you follow', link: `/inbox?c=${thread.id}` });
  await listen();
  await afterHours(agency, thread.id, { channel: input.channel, participantId: participant.id, person });
  await (await import('./rules-run.js')).everyMessageRules(agencyId, thread, { channel: input.channel, body, from: address, person, messageId: message!.id }).catch(logFailure('Rules for a message that arrived'));
  // "1" or "2" in answer to an appointment reminder that went to this very number: confirm, or ask staff to change it. Only when one member has
  // one waiting there; with none, or with two people's on a shared phone, the text just stands in the inbox and nothing is changed.
  let reply: string | null = null;
  if (input.channel === 'sms' && (meaning.kind === 'confirm' || meaning.kind === 'change')) {
    const { memberTextReply } = await import('../scheduling/booking.js');
    reply = (await openTags('own link', () => memberTextReply(agency, address!, meaning.kind as 'confirm' | 'change')).catch(logFailure('Answer to an appointment reminder')))?.text ?? null;
    if (reply) await addEvent(agencyId, thread.id, meaning.kind === 'confirm' ? `Replied 1 to an appointment reminder. Sent back: “${reply}”` : `Replied 2 to an appointment reminder: asked to change it. A task was made for staff. Sent back: “${reply}”`, null);
    else await addEvent(agencyId, thread.id, `Replied ${meaning.keyword}, but no single reminder is pending for this number. Nothing changed. Read it and reply.`, null);
  }
  return { handled: 'message', threadId: thread.id, messageId: message!.id, reply };
}

/** The away user's own words, by email, once to each conversation in each time away. Every sending rule applies; an automatic message is never answered. */
async function awayReply(agencyId: string, thread: ThreadRow, channel: string, person: Person | null): Promise<void> {
  // Nothing answers by itself in a sensitive or tagged conversation: a person decides what may be said there.
  if (channel !== 'email' || !person || !thread.assignee_id || thread.sensitive || (thread as { sensitive_tags?: string[] | null }).sensitive_tags?.length) return;
  const ooo = (await userSetting(agencyId, thread.assignee_id)).out_of_office; const words = ooo.autoReply?.trim(); if (!words) return;
  const { sendToPerson } = await import('./send.js');
  const answer = await sendToPerson({ agencyId, userId: null, to: { person: { object: person.object, id: person.id } }, channel: 'email', use: 'away_reply', words, subject: { en: 'Automatic reply', es: 'Respuesta automática' }, about: { object: 'conversation', id: thread.id }, key: `${thread.id}:away:${ooo.from ?? ''}:${ooo.until ?? ''}`,
    ...(person.quietStart ? {} : { urgent: 'Reply to a message that just arrived' }) });
  await addEvent(agencyId, thread.id, answer.sent ? (answer.again ? 'The automatic reply was already sent.' : `Automatic reply sent: “${words}”`) : `No automatic reply. ${answer.reasons[0] ?? ''}`, null);
}

// ---------- A member's communication log ----------

/** The numbers and the address on file that a person can agree for, each once. */
async function numbersOf(agencyId: string, person: Person): Promise<Array<{ channel: 'sms' | 'email'; address: string; label: string }>> {
  const [m] = person.kind === 'member' ? await query<{ phone_alt: string | null }>(`select phone_alt from o_member where agency_id = $1 and id = $2`, [agencyId, person.id]) : []; const out: Array<{ channel: 'sms' | 'email'; address: string; label: string }> = [];
  for (const [label, value] of [[person.kind === 'member' ? 'Main phone' : 'Phone', person.phone], ['Alternate phone', m?.phone_alt], ['Safe phone', person.safePhone]] as const) { const address = normalizeAddress('sms', value); if (address && !out.some((x) => x.address === address)) out.push({ channel: 'sms', address, label }); }
  const email = addressOf(person, 'email'); if (email) out.push({ channel: 'email', address: email, label: 'Email' }); return out;
}

export async function communicationLog(ctx: Ctx, object: string, id: string) {
  if (!ctx.can('conversation.view')) throw forbidden('Your role cannot open conversations.');
  await getRecord(ctx, object, id);
  const memberOnly = object === 'member';
  // Calls the person made to us stand in their conversations; ours are attempts to reach the member.
  const p: unknown[] = [ctx.agency.id, id]; const shown = memberOnly ? visibleSql(ctx, p) : '';
  const [blocked, other, consent, made, received] = await Promise.all([
    query(`select b.id, b.channel, b.to_address, b.purpose, b.outcome, b.reasons, b.created_at, b.thread_id, u.name as by_name from msg_block_log b left join "user" u on u.id = b.created_by
            where b.agency_id = $1 and (${memberOnly ? 'b.member_id = $2 or ' : ''}(b.person_object = $3 and b.person_id = $2)) order by b.created_at desc limit 100`, [ctx.agency.id, id, object]),
    memberOnly ? query(`select id, channel, coalesce(to_address, "to") as to_address, subject, case when meta->>'secret' = 'true' then 'Sign-in code (not shown)' else body end as body, status, error, kind, coalesce(scheduled_at, send_after) as scheduled_at, sent_at, created_at, meta->>'simulated' as simulated
                          from outbox_message where agency_id = $1 and member_id = $2 and coalesce(kind, '') <> 'conversation' order by created_at desc limit 100`, [ctx.agency.id, id]) : Promise.resolve([]),
    query(`select c.id, c.channel, c.address, c.action, c.keyword, c.honor_by, c.applied_at, c.source, c.method, c.created_at from msg_consent_log c
            where c.agency_id = $1 and exists (select 1 from jsonb_array_elements(c.people) p where p->>'id' = $2) order by c.created_at desc limit 50`, [ctx.agency.id, id]),
    memberOnly && ctx.can('outreach_attempt.view') ? query(`select a.id, a.attempted_at, a.outcome, a.duration_minutes, a.contact_used, a.comment, u.name as by_name from o_outreach_attempt a left join "user" u on u.id = a.staff_id
            where a.agency_id = $1 and a.member_id = $2 and a.method = 'phone' and a.deleted_at is null order by a.attempted_at desc limit 100`, [ctx.agency.id, id]) : Promise.resolve([]),
    memberOnly ? query(`select m.id, m.created_at as attempted_at, m.meta -> 'call' ->> 'outcome' as outcome_label, (m.meta -> 'call' ->> 'minutes')::int as duration_minutes, m.from_address as contact_used, case when m.purpose = 'sensitive' or t.sensitive then 'Sensitive' else m.body end as comment, m.author_name as by_name
            from msg_message m join ${T} t on t.id = m.thread_id where m.agency_id = $1 and t.member_id = $2 and m.channel = 'call' and m.direction = 'in' and m.deleted_at is null and ${shown} order by m.created_at desc limit 100`, p) : Promise.resolve([]),
  ]);
  const calls = [...made.map((c) => ({ ...(c as { attempted_at: string }), direction: 'out' })), ...received.map((c) => ({ ...(c as { attempted_at: string }), direction: 'in' }))].sort((a, b) => +new Date(b.attempted_at) - +new Date(a.attempted_at));
  const person = PERSON_OBJECTS.includes(object as never) ? await loadPerson(ctx.agency.id, object, id) : null;
  const addresses = [];
  if (person) {
    for (const channel of ['sms', 'email'] as const) {
      const address = addressOf(person, channel);
      const state = await addressState(ctx.agency.id, channel, address, { object, id });
      addresses.push({ channel, address, permission: channel === 'sms' ? person.okText : person.okEmail, ...state, ...(channel === 'sms' && address && (person.kind === 'member' || person.kind === 'helper') ? { agreement: await agreementFacts(ctx.agency.id, person, 'sms', address) } : {}) });
    }
  }
  // What to know before reaching a member, in one place (COMM-171).
  const [rules] = memberOnly ? await query(`select m.safe_phone, m.ok_voicemail, m.quiet_start::text as quiet_start, m.quiet_end::text as quiet_end, m.spoken_language, m.written_language, m.discreet_notices, m.unsafe_to_text,
      (select a.status from portal_account a where a.agency_id = m.agency_id and a.member_id = m.id order by a.status = 'active' desc limit 1) as website from o_member m where m.agency_id = $1 and m.id = $2`, [ctx.agency.id, id]) : [];
  return { rules: rules ?? null, blocked, other, consent, calls, addresses, agreements: await agreementsOf(ctx.agency.id, object, id), given_topics: messagingSettings(ctx.agency).givenTopics, topics: Object.entries(TOPICS).map(([value, t]) => ({ value, label: t.label, always_written: 'never' in t })),
    numbers: person ? await numbersOf(ctx.agency.id, person) : [], person: person ? { name: person.name, safetyHold: person.safetyHold, language: person.language, kind: person.kind, memberId: person.memberId, unsafeToText: person.unsafeToText === true } : null };
}

export async function setVerified(ctx: Ctx, input: { object: string; id: string; channel: 'sms' | 'email'; verified: boolean; how?: string | null }): Promise<void> {
  if (!ctx.can('conversation.edit')) throw forbidden();
  await getRecord(ctx, input.object, input.id);
  const person = await loadPerson(ctx.agency.id, input.object, input.id);
  const address = person ? addressOf(person, input.channel) : null;
  if (!person || !address) throw badRequest(`Add ${input.channel === 'sms' ? 'a phone number' : 'an email address'} to the record first.`);
  const at = now();
  await query(
    `insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, verified_by, verified_how, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (agency_id, channel, address, person_object, person_id) do update set verified_at = excluded.verified_at, verified_by = excluded.verified_by, verified_how = excluded.verified_how`,
    [ctx.agency.id, input.channel, address, input.object, input.id, input.verified ? at : null, input.verified ? ctx.user.id : null, input.how ?? null, at]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: input.object, recordId: input.id, recordLabel: person.name,
    summary: input.verified ? `Confirmed the ${input.channel === 'sms' ? 'phone number' : 'email address'} belongs to this person` : `Removed the confirmation of the ${input.channel === 'sms' ? 'phone number' : 'email address'}`, reason: input.how ?? null, ip: ctx.ip });
}
