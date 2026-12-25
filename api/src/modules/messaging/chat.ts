// Staff chat: direct messages and channels (for a team, a program or any topic), threads, mentions,
// reactions, shared files, unread counts and search. Chat is for coordination between staff;
// details about a member belong on the member's record, and the screens say so.
// Precedent: Microsoft Teams chats and channels (without calls and meetings).
// A member is named by a link to the record, never by name: each reader sees the name only when they may open that record.
// Nothing is erased: a deleted message and the earlier words of an edited one stay with the record.
import { assertOurs } from '../../platform/ours.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { notify } from './notify.js';
import { detectDetails, mentionIds, plainMentions } from './rules.js';

export interface ChatChannel { id: string; kind: 'channel' | 'dm'; name: string | null; topic: string | null; team_id: string | null; program_id: string | null; is_private: boolean; dm_key: string | null; archived_at: Date | null; created_by: string | null; last_message_at: Date | null }
const RECORD = /\[\[member:([0-9a-f-]{36})\]\]/g;
/** The words for a notification or a title: a mention reads as a name, a linked member as nobody in particular. */
export const chatText = (body: string) => plainMentions(body).replace(RECORD, 'a member record');

/** The names behind the linked records, for this reader only. A record they may not open has no name here. */
async function recordNames(ctx: Ctx, bodies: string[]): Promise<Record<string, string | null>> {
  const ids = [...new Set(bodies.flatMap((b) => [...b.matchAll(RECORD)].map((m) => m[1]!)))].slice(0, 100);
  const out: Record<string, string | null> = {};
  for (const id of ids) {
    const record = ctx.can('member.view') ? await getRecord(ctx, 'member', id).catch(ifMissing(null)) : null;
    out[id] = record ? String((record as Record<string, unknown>)._name ?? (record as Record<string, unknown>).name ?? 'Member') : null;
  }
  return out;
}

export interface ChatMessage { id: string; channel_id: string; parent_id: string | null; user_id: string; body: string; attachments: Array<{ id: string; name: string; mime?: string; size?: number }>; mentions: string[]; reactions: Record<string, string[]>; reply_count: number; edited_at: Date | null; deleted_at: Date | null; created_at: Date }

/** An outside auditor is no staff: no chat, no place in a list of people and no notice from it. In SQL, for the membership named `m`. */
const staffOnly = (m: string) => `not exists (select 1 from role ar where ar.id = ${m}.role_id and coalesce(ar.based_on, ar.key) = 'auditor')`;

/** Takes outside auditors out of every conversation, with the notices they got from one: at the start of the server, and for somebody who became one since. */
export async function removeAuditorsFromChat(agencyId?: string): Promise<void> {
  const who = `select ms.agency_id, ms.user_id from membership ms where ($1::uuid is null or ms.agency_id = $1) and not ${staffOnly('ms')}`;
  await query(`delete from chat_member where (agency_id, user_id) in (${who})`, [agencyId ?? null]);
  await query(`delete from notification where kind = 'chat' and (agency_id, user_id) in (${who})`, [agencyId ?? null]);
}

const activeUsers = async (agencyId: string, ids: string[]) => (await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and m.user_id = any($2::text[]) and ${staffOnly('m')}`, [agencyId, ids])).map((r) => r.user_id);

/** The first channel, `general`, holds everybody on staff, as a team's General channel does. It is made once (the index refuses a second one),
 *  and whoever joins the agency is added the next time anybody opens chat. */
async function ensureGeneral(ctx: Ctx): Promise<void> {
  const at = now();
  await removeAuditorsFromChat(ctx.agency.id);
  await query(`insert into chat_channel (agency_id, kind, name, topic, is_private, created_by, created_at) values ($1,'channel','general','Announcements and questions for everyone',false,$2,$3) on conflict do nothing`, [ctx.agency.id, ctx.user.id, at]);
  await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at, last_read_at) select c.id, c.agency_id, ms.user_id, $2::timestamptz, $2::timestamptz from chat_channel c join membership ms on ms.agency_id = c.agency_id and ms.status = 'active' and ${staffOnly('ms')}
    where c.agency_id = $1 and c.kind = 'channel' and c.name = 'general' and c.is_private = false and c.archived_at is null on conflict do nothing`, [ctx.agency.id, at]);
}

const isGeneral = (c: Pick<ChatChannel, 'kind' | 'name' | 'is_private'>) => c.kind === 'channel' && c.name === 'general' && !c.is_private;
/** Who keeps a channel: the person who made it, and whoever manages staff. */
const keeps = (ctx: Ctx, c: ChatChannel) => c.created_by === ctx.user.id || ctx.can('setup.users');

/** The shell asks for its counts while the window is in front, so that request is what says a person is here. */
export async function markPresent(ctx: Ctx): Promise<void> {
  await query(`insert into staff_presence (agency_id, user_id, seen_at) values ($1,$2,$3) on conflict (agency_id, user_id) do update set seen_at = excluded.seen_at`, [ctx.agency.id, ctx.user.id, now()]);
}

/** Who was here in the last three minutes. */
export async function presentNow(ctx: Ctx): Promise<string[]> {
  return (await query<{ user_id: string }>(`select user_id from staff_presence where agency_id = $1 and seen_at > $2`, [ctx.agency.id, new Date(now().getTime() - 3 * 60_000)])).map((r) => r.user_id);
}

export async function listChannels(ctx: Ctx, options: { archived?: boolean } = {}) {
  await ensureGeneral(ctx);
  const rows = await query<ChatChannel & { joined: boolean; muted: boolean; unread: number; mentions: number; members: string[]; gone: string[] }>(
    `select c.*, (m.user_id is not null) as joined, coalesce(m.muted, false) as muted,
            (select count(*)::int from chat_message x where x.channel_id = c.id and x.deleted_at is null and x.user_id <> $2 and m.user_id is not null and x.created_at > coalesce(m.last_read_at, m.joined_at)) as unread,
            (select count(*)::int from chat_message x where x.channel_id = c.id and x.deleted_at is null and m.user_id is not null and $2 = any(x.mentions) and x.created_at > coalesce(m.last_read_at, m.joined_at)) as mentions,
            (select coalesce(array_agg(cm.user_id), '{}') from chat_member cm join membership ms on ms.agency_id = c.agency_id and ms.user_id = cm.user_id and ms.status = 'active' and ${staffOnly('ms')} where cm.channel_id = c.id) as members,
            (select coalesce(array_agg(cm.user_id), '{}') from chat_member cm where cm.channel_id = c.id and not exists (select 1 from membership ms where ms.agency_id = c.agency_id and ms.user_id = cm.user_id and ms.status = 'active')) as gone
       from chat_channel c left join chat_member m on m.channel_id = c.id and m.user_id = $2
      where c.agency_id = $1 and c.archived_at is ${options.archived ? 'not null' : 'null'} and (m.user_id is not null or (c.kind = 'channel' and c.is_private = false))
      order by c.kind, lower(coalesce(c.name, '')), c.created_at`, [ctx.agency.id, ctx.user.id]);
  return rows;
}

export async function channelFor(ctx: Ctx, id: string, options: { mustBeMember?: boolean } = {}): Promise<ChatChannel & { joined: boolean }> {
  if (ctx.auditor) throw notFound('Channel');
  const [row] = await query<ChatChannel & { joined: boolean }>(
    `select c.*, (m.user_id is not null) as joined from chat_channel c left join chat_member m on m.channel_id = c.id and m.user_id = $3 where c.id = $1 and c.agency_id = $2`, [id, ctx.agency.id, ctx.user.id]);
  if (!row || (!row.joined && (row.kind === 'dm' || row.is_private))) throw notFound('Channel');
  if (options.mustBeMember && !row.joined) throw forbidden('Join this channel first.');
  return row;
}

export async function createChannel(ctx: Ctx, input: { name: string; topic?: string | null; isPrivate?: boolean; teamId?: string | null; programId?: string | null; memberIds?: string[] }) {
  const name = input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (name.length < 2) throw badRequest('Give the channel a name of at least two letters.');
  const clash = await query(`select 1 from chat_channel where agency_id = $1 and kind = 'channel' and name = $2 and archived_at is null`, [ctx.agency.id, name]);
  if (clash.length) throw badRequest('There is already a channel with this name.');
  await assertOurs(ctx.agency.id, 'teamId', 'team', input.teamId); await assertOurs(ctx.agency.id, 'programId', 'program', input.programId);
  const at = now();
  let members = [...new Set([ctx.user.id, ...(input.memberIds ?? [])])];
  if (input.teamId) members = [...new Set([...members, ...(await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and team_id = $2 and status = 'active'`, [ctx.agency.id, input.teamId])).map((r) => r.user_id)])];
  members = await activeUsers(ctx.agency.id, members);
  const [channel] = await query<ChatChannel>(`insert into chat_channel (agency_id, kind, name, topic, team_id, program_id, is_private, created_by, created_at) values ($1,'channel',$2,$3,$4,$5,$6,$7,$8) returning *`,
    [ctx.agency.id, name, input.topic?.trim() || null, input.teamId ?? null, input.programId ?? null, input.isPrivate === true, ctx.user.id, at]);
  for (const userId of members) await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,$4) on conflict do nothing`, [channel!.id, ctx.agency.id, userId, at]);
  return channel!;
}

/** Opens the direct conversation between these people (creating it the first time). */
export async function openDirect(ctx: Ctx, userIds: string[]) {
  const ids = await activeUsers(ctx.agency.id, [...new Set([ctx.user.id, ...userIds])]);
  if (ids.length < 2) throw badRequest('Choose at least one other person on your team.');
  if (ids.length > 9) throw badRequest('A direct conversation can have at most nine people. Create a channel instead.');
  const key = [...ids].sort().join('|');
  const at = now();
  const [existing] = await query<ChatChannel>(`select * from chat_channel where agency_id = $1 and dm_key = $2`, [ctx.agency.id, key]);
  if (existing) return existing;
  const [channel] = await query<ChatChannel>(`insert into chat_channel (agency_id, kind, is_private, dm_key, created_by, created_at) values ($1,'dm',true,$2,$3,$4) on conflict (agency_id, dm_key) where dm_key is not null do update set dm_key = excluded.dm_key returning *`, [ctx.agency.id, key, ctx.user.id, at]);
  for (const userId of ids) await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,$4) on conflict do nothing`, [channel!.id, ctx.agency.id, userId, at]);
  return channel!;
}

export async function updateChannel(ctx: Ctx, id: string, patch: { name?: string | null; topic?: string | null; archived?: boolean; muted?: boolean; join?: boolean; leave?: boolean; addMembers?: string[]; removeMembers?: string[] }) {
  const channel = await channelFor(ctx, id);
  const at = now();
  if (patch.leave && isGeneral(channel)) throw badRequest('Everybody stays in #general. You can turn its notifications off.');
  if (patch.join && channel.kind === 'channel') await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,$4) on conflict do nothing`, [id, ctx.agency.id, ctx.user.id, at]);
  if (patch.leave && channel.kind === 'channel') await query(`delete from chat_member where channel_id = $1 and user_id = $2`, [id, ctx.user.id]);
  if (patch.muted !== undefined) await query(`update chat_member set muted = $3 where channel_id = $1 and user_id = $2`, [id, ctx.user.id, patch.muted]);
  if (patch.name !== undefined) {
    if (!channel.joined || channel.kind !== 'dm') throw badRequest('Only a group chat you are in can be named.');
    await query(`update chat_channel set name = $2 where id = $1`, [id, patch.name?.trim().slice(0, 80) || null]);
  }
  if (patch.topic !== undefined || patch.archived !== undefined || patch.addMembers || patch.removeMembers) {
    if (!channel.joined) throw forbidden('Join this channel first.');
    if (patch.topic !== undefined) await query(`update chat_channel set topic = $2 where id = $1`, [id, patch.topic?.trim() || null]);
    if (patch.archived !== undefined) {
      if (channel.kind !== 'channel' || isGeneral(channel)) throw badRequest('This conversation cannot be archived.');
      if (!keeps(ctx, channel)) throw forbidden('Only the person who created the channel or an administrator can archive it.');
      await query(`update chat_channel set archived_at = $2 where id = $1`, [id, patch.archived ? at : null]);
    }
    if (channel.kind === 'channel') {
      for (const userId of await activeUsers(ctx.agency.id, patch.addMembers ?? [])) {
        const added = await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,$4) on conflict do nothing returning user_id`, [id, ctx.agency.id, userId, at]);
        if (added.length && userId !== ctx.user.id) await notify(ctx.agency.id, userId, { event: 'chat.mention', kind: 'chat', title: `${ctx.user.name} added you to #${channel.name}`, link: `/chat?c=${id}` });
      }
      if (patch.removeMembers?.length && (isGeneral(channel) || !keeps(ctx, channel))) throw forbidden(isGeneral(channel) ? 'Everybody stays in #general.' : 'Only the person who created the channel or an administrator can remove people.');
      if (patch.removeMembers?.length) await query(`delete from chat_member where channel_id = $1 and user_id = any($2::text[])`, [id, patch.removeMembers]);
    }
  }
}

export async function listMessages(ctx: Ctx, channelId: string, options: { before?: string | null; around?: string | null; parentId?: string | null; limit?: number } = {}) {
  const channel = await channelFor(ctx, channelId);
  const limit = Math.min(200, Math.max(1, options.limit ?? 60));
  const params: unknown[] = [channelId];
  let where = 'channel_id = $1';
  if (options.parentId) { params.push(options.parentId); where += ` and (parent_id = $${params.length} or id = $${params.length})`; } else where += ' and parent_id is null';
  let rows: ChatMessage[]; let more = false; let newer = false;
  if (options.around) {
    // A found or linked message with what was said before and after it, however long ago.
    const [target] = await query<{ created_at: Date }>(`select created_at from chat_message where id = $1 and channel_id = $2`, [options.around, channelId]);
    if (!target) throw notFound('Message');
    params.push(target.created_at); const half = Math.ceil(limit / 2);
    const older = await query<ChatMessage>(`select * from chat_message where ${where} and created_at <= $${params.length} order by created_at desc limit ${half + 1}`, params);
    const later = await query<ChatMessage>(`select * from chat_message where ${where} and created_at > $${params.length} order by created_at limit ${half + 1}`, params);
    more = older.length > half; newer = later.length > half; rows = [...older.slice(0, half).reverse(), ...later.slice(0, half)];
  } else {
    if (options.before) { params.push(options.before); where += ` and created_at < $${params.length}`; }
    const found = await query<ChatMessage>(`select * from chat_message where ${where} order by created_at desc limit ${limit + 1}`, params);
    more = found.length > limit; rows = found.slice(0, limit).reverse();
  }
  const messages = rows.map(({ history: _kept, ...m }: ChatMessage & { history?: unknown }) => (m.deleted_at ? { ...m, body: '', attachments: [] } : m));
  // In a direct conversation each side sees how far the other has read.
  const seen = channel.kind === 'dm' && !options.parentId ? await query<{ user_id: string; last_read_at: Date | null }>(`select user_id, last_read_at from chat_member where channel_id = $1 and user_id <> $2`, [channelId, ctx.user.id]) : [];
  return { messages, more, newer, seen, records: await recordNames(ctx, messages.map((m) => m.body)) };
}

export async function postMessage(ctx: Ctx, channelId: string, input: { body: string; parentId?: string | null; attachments?: ChatMessage['attachments'] }) {
  const channel = await channelFor(ctx, channelId, { mustBeMember: true });
  if (channel.archived_at) throw badRequest('This channel is archived.');
  const body = input.body.trim();
  if (!body && !(input.attachments ?? []).length) throw badRequest('Write a message first.');
  if (body.length > 8000) throw badRequest('This message is too long. Keep it under 8,000 characters.');
  const at = now();
  if (input.parentId) {
    const parent = await query<{ parent_id: string | null }>(`select parent_id from chat_message where id = $1 and channel_id = $2`, [input.parentId, channelId]);
    if (!parent[0]) throw notFound('Message');
    if (parent[0].parent_id) throw badRequest('Reply to the first message in the thread.');
  }
  // Whoever left the agency reads nothing any more.
  const members = await query<{ user_id: string; muted: boolean; here: boolean }>(`select cm.user_id, cm.muted, exists (select 1 from membership ms where ms.agency_id = cm.agency_id and ms.user_id = cm.user_id and ms.status = 'active' and ${staffOnly('ms')}) as here from chat_member cm where cm.channel_id = $1 and cm.user_id <> $2`, [channelId, ctx.user.id]);
  if (channel.kind === 'dm' && !members.some((m) => m.here)) throw badRequest('Nobody else in this conversation can read it any more.');
  const named = mentionIds(body);
  // “@everyone” stands for the people in the conversation.
  const mentions = named.includes('everyone') ? members.filter((m) => m.here).map((m) => m.user_id) : named;
  const [message] = await query<ChatMessage>(`insert into chat_message (agency_id, channel_id, parent_id, user_id, body, attachments, mentions, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [ctx.agency.id, channelId, input.parentId ?? null, ctx.user.id, body, JSON.stringify(input.attachments ?? []), mentions, at]);
  if (input.parentId) await query(`update chat_message set reply_count = reply_count + 1 where id = $1`, [input.parentId]);
  await query(`update chat_channel set last_message_at = $2 where id = $1`, [channelId, at]);
  await query(`update chat_member set last_read_at = $3 where channel_id = $1 and user_id = $2`, [channelId, ctx.user.id, at]);
  const inThread = input.parentId ? new Set((await query<{ user_id: string }>(`select distinct user_id from chat_message where (id = $1 or parent_id = $1) and deleted_at is null`, [input.parentId])).map((r) => r.user_id)) : new Set<string>();
  const where = channel.kind === 'dm' ? 'a direct message' : `#${channel.name}`;
  const link = `/chat?c=${channelId}&m=${message!.id}`; const said = chatText(body).slice(0, 140) || 'A file';
  for (const m of members) {
    if (mentions.includes(m.user_id)) await notify(ctx.agency.id, m.user_id, { event: 'chat.mention', kind: 'chat', title: `${ctx.user.name} mentioned you in ${where}`, body: said, link });
    else if (m.muted) continue;
    else if (channel.kind === 'dm') await notify(ctx.agency.id, m.user_id, { event: 'chat.direct', kind: 'chat', title: `${ctx.user.name} sent you a message`, body: said, link });
    else if (inThread.has(m.user_id)) await notify(ctx.agency.id, m.user_id, { event: 'chat.reply', kind: 'chat', title: `${ctx.user.name} replied in ${where}`, body: said, link });
  }
  const details = detectDetails(body);
  return { message: message!, warning: details.length ? `This looks like it includes ${details.join(' and ')}. Details about a member belong on the member’s record, not in chat.` : null };
}

export async function editMessage(ctx: Ctx, id: string, patch: { body?: string; delete?: boolean; restore?: boolean; react?: string }) {
  const [message] = await query<ChatMessage>(`select * from chat_message where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!message || (message.deleted_at && !patch.restore)) throw notFound('Message');
  const channel = await channelFor(ctx, message.channel_id, { mustBeMember: true });
  if (channel.archived_at) throw badRequest('This channel is archived.');
  const at = now();
  if (patch.react) {
    const emoji = patch.react.slice(0, 16);
    const reactions = { ...(message.reactions ?? {}) };
    const users = new Set(reactions[emoji] ?? []);
    if (users.has(ctx.user.id)) users.delete(ctx.user.id); else users.add(ctx.user.id);
    if (users.size) reactions[emoji] = [...users]; else delete reactions[emoji];
    if (Object.keys(reactions).length > 20) throw badRequest('This message has too many different reactions.');
    await query(`update chat_message set reactions = $2 where id = $1`, [id, JSON.stringify(reactions)]);
    return;
  }
  if (message.user_id !== ctx.user.id) throw forbidden('You can change only your own messages.');
  if (patch.restore) {
    if (!message.deleted_at) return;
    await query(`update chat_message set deleted_at = null where id = $1`, [id]);
    if (message.parent_id) await query(`update chat_message set reply_count = reply_count + 1 where id = $1`, [message.parent_id]);
  } else if (patch.delete) {
    await query(`update chat_message set deleted_at = $2 where id = $1`, [id, at]);
    if (message.parent_id) await query(`update chat_message set reply_count = greatest(reply_count - 1, 0) where id = $1`, [message.parent_id]);
  } else if (patch.body !== undefined) {
    const body = patch.body.trim();
    if (!body) throw badRequest('Write a message first.');
    if (body === message.body) return;
    await query(`update chat_message set body = $2, edited_at = $3, mentions = $4, history = history || jsonb_build_array(jsonb_build_object('body', body, 'until', $3::timestamptz)) where id = $1`, [id, body, at, mentionIds(body)]);
  }
}

export async function markChannelRead(ctx: Ctx, channelId: string): Promise<void> {
  await query(`update chat_member set last_read_at = $3 where channel_id = $1 and user_id = $2 and agency_id = $4`, [channelId, ctx.user.id, now(), ctx.agency.id]);
  // What was read in the conversation is read in the bell too.
  await query(`update notification set read_at = $3 where agency_id = $1 and user_id = $2 and kind = 'chat' and read_at is null and link like $4`, [ctx.agency.id, ctx.user.id, now(), `/chat?c=${channelId}&%`]);
}

export async function searchChat(ctx: Ctx, q: string) {
  const text = q.trim();
  if (text.length < 2) return { results: [], records: {} };
  const found = await query<{ body: string }>(
    `select x.id, x.channel_id, x.parent_id, x.user_id, x.body, x.created_at, c.kind, c.name from chat_message x join chat_channel c on c.id = x.channel_id
      where x.agency_id = $1 and x.deleted_at is null and (to_tsvector('simple', x.body) @@ plainto_tsquery('simple', $3) or x.body ilike $4)
        and (exists (select 1 from chat_member m where m.channel_id = c.id and m.user_id = $2) or (c.kind = 'channel' and c.is_private = false))
      order by x.created_at desc limit 50`, [ctx.agency.id, ctx.user.id, text, `%${text.replace(/[%_\\]/g, '\\$&')}%`]);
  return { results: found, records: await recordNames(ctx, found.map((f) => f.body)) };
}

export async function chatUnread(ctx: Ctx): Promise<number> {
  const [row] = await query<{ n: number }>(
    `select count(*)::int as n from chat_message x join chat_member m on m.channel_id = x.channel_id and m.user_id = $2 join chat_channel c on c.id = x.channel_id
      where x.agency_id = $1 and x.deleted_at is null and x.user_id <> $2 and c.archived_at is null and m.muted = false and x.created_at > coalesce(m.last_read_at, m.joined_at)`, [ctx.agency.id, ctx.user.id]);
  return row?.n ?? 0;
}
