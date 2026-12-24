// Secure messages have one store: the conversations of the Inbox. What a member (or a helper) reads and writes in the member app is the 'secure' channel of the
// conversations held with that person, whatever subject staff gave them. A helper has messages of their own and never sees the member's.
// Precedent: MyChart messages, which staff answer from their In Basket.
import { query, transaction } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { jobMayFinish, jobMayRun } from '../platform-console/holdings.js';
import { loadAgency } from './settings.js';
import { loadPerson } from './people.js';
import { addParticipant, createThread, markRead, receiveInbound, sendMessage, visibleSql, type SendResult } from './service.js';
import './tables.js';

const T = 'o_conversation';
/** The person in the member app: the member, or one helper by their contact record. */
export interface AppPerson { object: 'member' | 'member_contact'; id: string; memberId: string }
export interface AppMessage { id: string; /** The conversation or this message is marked sensitive: reading it asks who is there (COMM-097). */ guarded: boolean; replies_off: boolean | null; category: string | null; assignee_id: string | null; thread_id: string; direction: 'in' | 'out'; author_name: string; author_role: string | null; author_user_id: string | null; body: string; read_at: Date | null; created_at: Date; attachments: Array<{ id: string; name: string; mime?: string; size?: number }> }

/** Secure messages to or from this person. What was stopped or removed never shows. $1 agency, $2 record type, $3 person. */
const MINE = `from msg_message m join ${T} t on t.id = m.thread_id and t.deleted_at is null join msg_participant p on p.thread_id = m.thread_id and p.ref_object = $2 and p.ref_id = $3
  where m.agency_id = $1 and m.channel = 'secure' and m.deleted_at is null and ((m.direction = 'in' and m.author_ref_id = $3) or (m.direction = 'out' and m.recipient_participant_id = p.id and m.status <> 'blocked'))`;
const COLUMNS = `m.id, (coalesce(t.sensitive, false) or m.purpose = 'sensitive' or coalesce(cardinality(t.sensitive_tags), 0) > 0) as guarded, t.replies_off, t.category, t.assignee_id, m.thread_id, m.direction, coalesce(m.author_name, '') as author_name, m.author_user_id, m.body, m.read_at, m.created_at, m.attachments,
  (select coalesce(nullif(sa.title, ''), r.name) from membership ms join role r on r.id = ms.role_id left join staff_account sa on sa.agency_id = ms.agency_id and sa.user_id = ms.user_id where ms.agency_id = m.agency_id and ms.user_id = m.author_user_id limit 1) as author_role`;

/** Every message, oldest first. With `ctx`, only from the conversations that staff member may open. */
export async function appMessages(agencyId: string, who: AppPerson, ctx?: Ctx): Promise<AppMessage[]> {
  const params: unknown[] = [agencyId, who.object, who.id];
  const seen = ctx ? ` and ${visibleSql(ctx, params)}` : '';
  return query<AppMessage>(`select ${COLUMNS} ${MINE}${seen} order by m.created_at, m.id`, params);
}

export async function appUnread(agencyId: string, who: AppPerson): Promise<number> {
  const [row] = await query<{ n: number }>(`select count(*)::int as n ${MINE} and m.direction = 'out' and m.read_at is null`, [agencyId, who.object, who.id]);
  return row!.n;
}

/** The person opened their messages: staff see when each one was read. */
export async function appMarkRead(agencyId: string, who: AppPerson, proven = true): Promise<void> {
  const at = now(); const seen = proven ? '' : ` and not (coalesce(t.sensitive, false) or coalesce(m.purpose, '') = 'sensitive' or coalesce(cardinality(t.sensitive_tags), 0) > 0)`;
  await query(`update msg_message set read_at = $4 where id in (select m.id ${MINE} and m.direction = 'out' and m.read_at is null${seen})`, [agencyId, who.object, who.id, at]);
  await query(`update msg_participant set last_read_at = $4 where agency_id = $1 and ref_object = $2 and ref_id = $3`, [agencyId, who.object, who.id, at]);
}

/** The conversation a new message belongs to: the latest with this person that used the secure channel and is open, or was closed less than 14 days ago (the same rule as for a text). */
async function currentThread(agencyId: string, who: AppPerson, ctx?: Ctx, answerable = false): Promise<{ threadId: string; participantId: string } | null> {
  const params: unknown[] = [agencyId, who.object, who.id, new Date(now().getTime() - 14 * 86_400_000)];
  const seen = ctx ? ` and ${visibleSql(ctx, params)}` : '';
  const [row] = await query<{ threadId: string; participantId: string }>(
    `select t.id as "threadId", p.id as "participantId" from ${T} t join msg_participant p on p.thread_id = t.id and p.ref_object = $2 and p.ref_id = $3
      where t.agency_id = $1 and t.deleted_at is null and t.merged_into_id is null and (t.status <> 'closed' or t.closed_at > $4)${answerable ? ' and t.replies_off is not true' : ''} and exists (select 1 from msg_message m where m.thread_id = t.id and m.channel = 'secure' and m.deleted_at is null
        and (m.author_ref_id = $3 or m.recipient_participant_id = p.id))${seen} order by t.last_message_at desc nulls last limit 1`, params);
  return row ?? null;
}

async function openThread(agencyId: string, who: AppPerson, category: string | null = null): Promise<{ threadId: string; participantId: string }> {
  const person = await loadPerson(agencyId, who.object, who.id);
  if (!person) throw notFound('Person');
  const at = now(); const helper = who.object === 'member_contact';
  const [thread] = await query<{ id: string }>(
    `insert into ${T} (agency_id, subject, status, priority, member_id, linked_object, linked_id, linked_name, message_count, tags, category, created_at, updated_at) values ($1,$2,'open','normal',$3,$4,$5,$6,0,'{}',$8,$7,$7) returning id`,
    [agencyId, `Secure message from ${person.name}`.slice(0, 200), who.memberId, helper ? who.object : null, helper ? who.id : null, helper ? person.name : null, at, category]);
  const participant = await addParticipant(agencyId, thread!.id, { object: who.object, id: who.id }, { primary: true });
  if (person.memberName) await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_at) values ($1,$2,'member',$3,$4,$5) on conflict do nothing`, [agencyId, thread!.id, who.memberId, person.memberName, at]);
  return { threadId: thread!.id, participantId: participant.id };
}

/**
 * May this person write now? With Messaging in the package, always. After it ended, a conversation that is still open can be answered until the open work is finished,
 * and a new one does not start. What was written stays readable.
 */
export async function mayWrite(agencyId: string, who: AppPerson): Promise<boolean> {
  const agency = await loadAgency(agencyId); if (!agency) return false;
  if (jobMayRun(agency, 'messaging')) return true;
  return jobMayFinish(agency, 'messaging') && (await currentThread(agencyId, who)) !== null;
}

/** The message already stored for this key, so that a phone that sends twice adds nothing (PORT-167). */
export async function sentAlready(agencyId: string, key: string): Promise<string | null> {
  const [row] = await query<{ id: string }>(`select id from msg_message where agency_id = $1 and meta->>'provider_id' = $2 limit 1`, [agencyId, `app:${key}`]);
  return row?.id ?? null;
}

export interface FromApp {
  /** A reply goes to this conversation, which must be one of this person's. */ threadId?: string | null;
  /** A new message about this topic starts a conversation of its own, which the team for the topic receives. */ category?: string | null;
  /** Stores the files against the conversation and says what they are. */ files?: (threadId: string) => Promise<Array<{ id: string; name: string; mime?: string; size?: number }>>;
  key?: string | null;
}

/** Written in the member app. It lands in the Inbox like any other message: assigned, counted, and with a notification. */
export async function fromApp(agencyId: string, who: AppPerson, body: string, more: FromApp = {}): Promise<string> {
  if (!(await mayWrite(agencyId, who))) throw badRequest('Messages can no longer be sent here. Please call your care team.');
  if (more.key) { const before = await sentAlready(agencyId, more.key); if (before) return before; }
  let to: { threadId: string; participantId: string } | null = null;
  if (more.threadId) {
    const [mine] = await query<{ participantId: string; off: boolean | null }>(`select p.id as "participantId", t.replies_off as off ${MINE} and m.thread_id = $4 limit 1`, [agencyId, who.object, who.id, more.threadId]);
    if (!mine) throw notFound('Conversation');
    if (mine.off) throw badRequest('Your care team turned replies off here. Choose “Call me instead”, or write a new message.');
    to = { threadId: more.threadId, participantId: mine.participantId };
  }
  to ??= more.category ? await openThread(agencyId, who, more.category) : (await currentThread(agencyId, who, undefined, true)) ?? (await openThread(agencyId, who));
  const attachments = more.files ? await more.files(to.threadId) : [];
  const { messageId } = await receiveInbound(agencyId, { channel: 'secure', from: '', participantId: to.participantId, body, attachments, providerId: more.key ? `app:${more.key}` : undefined });
  return messageId!;
}

/** Written by staff on the member's record. The same rules decide as for one written in the Inbox. */
export async function toApp(ctx: Ctx, who: AppPerson, body: string): Promise<SendResult> {
  let to = await currentThread(ctx.agency.id, who, ctx); const fresh = !to;
  if (!to) {
    const thread = await createThread(ctx, { person: { object: who.object, id: who.id }, memberId: who.memberId, subject: 'Secure message' });
    to = { threadId: thread.id, participantId: (await addParticipant(ctx.agency.id, thread.id, { object: who.object, id: who.id })).id };
  }
  const sent = await sendMessage(ctx, to.threadId, { channel: 'secure', body, participantId: to.participantId, promptBy: 'auto' });
  if (sent.outcome === 'blocked') {
    // A first message the rules refuse leaves no empty conversation behind.
    if (fresh) await query(`update ${T} set deleted_at = $2 where id = $1`, [to.threadId, now()]);
    throw badRequest(sent.reasons.join(' '));
  }
  return sent;
}

/** Staff opened the messages on the member's record: the same conversations are read in the Inbox. */
export async function staffRead(ctx: Ctx, messages: AppMessage[]): Promise<void> {
  if (ctx.can('conversation.view')) for (const id of new Set(messages.map((m) => m.thread_id))) await markRead(ctx, id);
}

/** Messages from before there was one store (portal_message). Each person's go into one conversation, with their own times, names and read marks. Safe to run again. */
export async function moveOldAppMessages(): Promise<number> {
  const people = await query<{ agency_id: string; member_id: string; thread: string; contact_id: string | null }>(
    `select distinct m.agency_id, m.member_id, m.thread, g.contact_id from portal_message m
       left join lateral (select contact_id from portal_grant g where g.agency_id = m.agency_id and g.member_id = m.member_id and m.thread = 'helper:' || g.account_id::text order by g.created_at desc limit 1) g on true where m.moved_to is null`);
  let moved = 0;
  for (const x of people) await inAgency(x.agency_id, async () => {
    const contact = x.thread === 'member' ? null : x.contact_id;
    const who: AppPerson = contact ? { object: 'member_contact', id: contact, memberId: x.member_id } : { object: 'member', id: x.member_id, memberId: x.member_id };
    if (x.thread !== 'member' && !contact) { console.error('Member website messages of a helper without a contact record were left in place'); return; }
    if (!(await loadPerson(x.agency_id, who.object, who.id))) return; // the member or helper was deleted: nothing to show it to
    const to = (await currentThread(x.agency_id, who)) ?? (await openThread(x.agency_id, who));
    moved += await transaction(async (q) => {
      const rows = await q<{ id: string }>(
        `insert into msg_message (id, agency_id, thread_id, direction, channel, author_kind, author_user_id, author_ref_id, author_name, recipient_participant_id, body, status, meta, read_at, sent_at, created_at)
         select o.id, o.agency_id, $4, o.direction, 'secure', case when o.direction = 'out' then 'staff' when $5 = 'member' then 'member' else 'helper' end, case when o.direction = 'out' then o.author_user_id end,
                case when o.direction = 'in' then $6::uuid end, o.author_name, case when o.direction = 'out' then $7::uuid end, o.body, case when o.direction = 'out' then 'sent' else 'received' end, '{"moved": true}',
                case when o.direction = 'out' then o.read_at end, o.created_at, o.created_at
           from portal_message o where o.agency_id = $1 and o.member_id = $2 and o.thread = $3 and o.moved_to is null on conflict (id) do nothing returning id`,
        [x.agency_id, x.member_id, x.thread, to.threadId, who.object, who.id, to.participantId]);
      await q(`update portal_message set moved_to = $4 where agency_id = $1 and member_id = $2 and thread = $3 and moved_to is null`, [x.agency_id, x.member_id, x.thread, to.threadId]);
      await q(
        `update ${T} t set message_count = s.n, last_message_at = s.last, last_inbound_at = s.last_in, last_preview = left(s.body, 140), channel = 'secure',
                status = case when s.dir = 'in' then 'open' else 'pending' end, assignee_id = coalesce(t.assignee_id, (select care_manager_id from o_member where id = $2))
           from (select count(*)::int as n, max(created_at) as last, max(created_at) filter (where direction = 'in') as last_in, (array_agg(body order by created_at desc))[1] as body, (array_agg(direction order by created_at desc))[1] as dir
                   from msg_message where thread_id = $1 and deleted_at is null and direction <> 'internal') s where t.id = $1`, [to.threadId, x.member_id]);
      return rows.length;
    });
  });
  return moved;
}
