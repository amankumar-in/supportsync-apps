// Staff chat: direct messages and channels (for a team, a program or any topic), threads, mentions,
// reactions, shared files, unread counts and search. Chat is for coordination between staff;
// details about a member belong on the member's record, and the screens say so.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { notify } from './notify.js';
import { detectDetails, mentionIds, plainMentions } from './rules.js';

export interface ChatChannel { id: string; kind: 'channel' | 'dm'; name: string | null; topic: string | null; team_id: string | null; program_id: string | null; is_private: boolean; dm_key: string | null; archived_at: Date | null; created_by: string | null; last_message_at: Date | null }
export interface ChatMessage { id: string; channel_id: string; parent_id: string | null; user_id: string; body: string; attachments: Array<{ id: string; name: string; mime?: string; size?: number }>; mentions: string[]; reactions: Record<string, string[]>; reply_count: number; edited_at: Date | null; deleted_at: Date | null; created_at: Date }

const activeUsers = async (agencyId: string, ids: string[]) => (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [agencyId, ids])).map((r) => r.user_id);

/** Creates the agency's first channel so the page is never empty. */
async function ensureGeneral(ctx: Ctx): Promise<void> {
  const any = await query(`select 1 from chat_channel where agency_id = $1 and kind = 'channel' limit 1`, [ctx.agency.id]);
  if (any.length) return;
  const at = now();
  const [channel] = await query<{ id: string }>(`insert into chat_channel (agency_id, kind, name, topic, is_private, created_by, created_at) values ($1,'channel','general','Announcements and questions for everyone',false,$2,$3) returning id`, [ctx.agency.id, ctx.user.id, at]);
  await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at, last_read_at) values ($1,$2,$3,$4,$4) on conflict do nothing`, [channel!.id, ctx.agency.id, ctx.user.id, at]);
}

/** The shell asks for its counts while the window is in front, so that request is what says a person is here. */
export async function markPresent(ctx: Ctx): Promise<void> {
  await query(`insert into staff_presence (agency_id, user_id, seen_at) values ($1,$2,$3) on conflict (agency_id, user_id) do update set seen_at = excluded.seen_at`, [ctx.agency.id, ctx.user.id, now()]);
}

/** Who was here in the last three minutes. */
export async function presentNow(ctx: Ctx): Promise<string[]> {
  return (await query<{ user_id: string }>(`select user_id from staff_presence where agency_id = $1 and seen_at > $2`, [ctx.agency.id, new Date(now().getTime() - 3 * 60_000)])).map((r) => r.user_id);
}

export async function listChannels(ctx: Ctx) {
  await ensureGeneral(ctx);
  const rows = await query<ChatChannel & { joined: boolean; muted: boolean; unread: number; mentions: number; members: string[] }>(
    `select c.*, (m.user_id is not null) as joined, coalesce(m.muted, false) as muted,
            (select count(*)::int from chat_message x where x.channel_id = c.id and x.deleted_at is null and x.user_id <> $2 and m.user_id is not null and x.created_at > coalesce(m.last_read_at, m.joined_at)) as unread,
            (select count(*)::int from chat_message x where x.channel_id = c.id and x.deleted_at is null and m.user_id is not null and $2 = any(x.mentions) and x.created_at > coalesce(m.last_read_at, m.joined_at)) as mentions,
            (select coalesce(array_agg(cm.user_id), '{}') from chat_member cm where cm.channel_id = c.id) as members
       from chat_channel c left join chat_member m on m.channel_id = c.id and m.user_id = $2
      where c.agency_id = $1 and c.archived_at is null and (m.user_id is not null or (c.kind = 'channel' and c.is_private = false))
      order by c.kind, lower(coalesce(c.name, '')), c.created_at`, [ctx.agency.id, ctx.user.id]);
  return rows;
}

export async function channelFor(ctx: Ctx, id: string, options: { mustBeMember?: boolean } = {}): Promise<ChatChannel & { joined: boolean }> {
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

export async function updateChannel(ctx: Ctx, id: string, patch: { topic?: string | null; archived?: boolean; muted?: boolean; join?: boolean; leave?: boolean; addMembers?: string[]; removeMembers?: string[] }) {
  const channel = await channelFor(ctx, id);
  const at = now();
  if (patch.join && channel.kind === 'channel') await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,$4) on conflict do nothing`, [id, ctx.agency.id, ctx.user.id, at]);
  if (patch.leave && channel.kind === 'channel') await query(`delete from chat_member where channel_id = $1 and user_id = $2`, [id, ctx.user.id]);
  if (patch.muted !== undefined) await query(`update chat_member set muted = $3 where channel_id = $1 and user_id = $2`, [id, ctx.user.id, patch.muted]);
  if (patch.topic !== undefined || patch.archived !== undefined || patch.addMembers || patch.removeMembers) {
    if (!channel.joined) throw forbidden('Join this channel first.');
    if (patch.topic !== undefined) await query(`update chat_channel set topic = $2 where id = $1`, [id, patch.topic?.trim() || null]);
    if (patch.archived !== undefined) {
      if (channel.created_by !== ctx.user.id && !ctx.can('setup.users')) throw forbidden('Only the person who created the channel or an administrator can archive it.');
      await query(`update chat_channel set archived_at = $2 where id = $1`, [id, patch.archived ? at : null]);
    }
    if (channel.kind === 'channel') {
      for (const userId of await activeUsers(ctx.agency.id, patch.addMembers ?? [])) {
        const added = await query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,$4) on conflict do nothing returning user_id`, [id, ctx.agency.id, userId, at]);
        if (added.length && userId !== ctx.user.id) await notify(ctx.agency.id, userId, { event: 'chat.mention', kind: 'chat', title: `${ctx.user.name} added you to #${channel.name}`, link: `/chat?c=${id}` });
      }
      if (patch.removeMembers?.length) await query(`delete from chat_member where channel_id = $1 and user_id = any($2::text[])`, [id, patch.removeMembers]);
    }
  }
}

export async function listMessages(ctx: Ctx, channelId: string, options: { before?: string | null; parentId?: string | null; limit?: number } = {}) {
  await channelFor(ctx, channelId);
  const limit = Math.min(200, Math.max(1, options.limit ?? 60));
  const params: unknown[] = [channelId];
  let where = 'channel_id = $1';
  if (options.parentId) { params.push(options.parentId); where += ` and (parent_id = $${params.length} or id = $${params.length})`; } else where += ' and parent_id is null';
  if (options.before) { params.push(options.before); where += ` and created_at < $${params.length}`; }
  const rows = await query<ChatMessage>(`select * from chat_message where ${where} order by created_at desc limit ${limit + 1}`, params);
  const more = rows.length > limit;
  return { messages: rows.slice(0, limit).reverse().map((m) => (m.deleted_at ? { ...m, body: '', attachments: [] } : m)), more };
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
  const mentions = mentionIds(body);
  const [message] = await query<ChatMessage>(`insert into chat_message (agency_id, channel_id, parent_id, user_id, body, attachments, mentions, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [ctx.agency.id, channelId, input.parentId ?? null, ctx.user.id, body, JSON.stringify(input.attachments ?? []), mentions, at]);
  if (input.parentId) await query(`update chat_message set reply_count = reply_count + 1 where id = $1`, [input.parentId]);
  await query(`update chat_channel set last_message_at = $2 where id = $1`, [channelId, at]);
  await query(`update chat_member set last_read_at = $3 where channel_id = $1 and user_id = $2`, [channelId, ctx.user.id, at]);
  const members = await query<{ user_id: string; muted: boolean }>(`select user_id, muted from chat_member where channel_id = $1 and user_id <> $2`, [channelId, ctx.user.id]);
  const where = channel.kind === 'dm' ? 'a direct message' : `#${channel.name}`;
  for (const m of members) {
    if (mentions.includes(m.user_id)) await notify(ctx.agency.id, m.user_id, { event: 'chat.mention', kind: 'chat', title: `${ctx.user.name} mentioned you in ${where}`, body: plainMentions(body).slice(0, 140), link: `/chat?c=${channelId}` });
    else if (channel.kind === 'dm' && !m.muted) await notify(ctx.agency.id, m.user_id, { event: 'chat.direct', kind: 'chat', title: `${ctx.user.name} sent you a message`, body: plainMentions(body).slice(0, 140), link: `/chat?c=${channelId}` });
  }
  const details = detectDetails(body);
  return { message: message!, warning: details.length ? `This looks like it includes ${details.join(' and ')}. Details about a member belong on the member’s record, not in chat.` : null };
}

export async function editMessage(ctx: Ctx, id: string, patch: { body?: string; delete?: boolean; react?: string }) {
  const [message] = await query<ChatMessage>(`select * from chat_message where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!message || message.deleted_at) throw notFound('Message');
  await channelFor(ctx, message.channel_id, { mustBeMember: true });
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
  if (patch.delete) {
    await query(`update chat_message set deleted_at = $2 where id = $1`, [id, at]);
    if (message.parent_id) await query(`update chat_message set reply_count = greatest(reply_count - 1, 0) where id = $1`, [message.parent_id]);
  } else if (patch.body !== undefined) {
    const body = patch.body.trim();
    if (!body) throw badRequest('Write a message first.');
    await query(`update chat_message set body = $2, edited_at = $3, mentions = $4 where id = $1`, [id, body, at, mentionIds(body)]);
  }
}

export async function markChannelRead(ctx: Ctx, channelId: string): Promise<void> {
  await query(`update chat_member set last_read_at = $3 where channel_id = $1 and user_id = $2 and agency_id = $4`, [channelId, ctx.user.id, now(), ctx.agency.id]);
}

export async function searchChat(ctx: Ctx, q: string) {
  const text = q.trim();
  if (text.length < 2) return [];
  return query(
    `select x.id, x.channel_id, x.parent_id, x.user_id, x.body, x.created_at, c.kind, c.name from chat_message x join chat_channel c on c.id = x.channel_id
      where x.agency_id = $1 and x.deleted_at is null and (to_tsvector('simple', x.body) @@ plainto_tsquery('simple', $3) or x.body ilike $4)
        and (exists (select 1 from chat_member m where m.channel_id = c.id and m.user_id = $2) or (c.kind = 'channel' and c.is_private = false))
      order by x.created_at desc limit 50`, [ctx.agency.id, ctx.user.id, text, `%${text.replace(/[%_\\]/g, '\\$&')}%`]);
}

export async function chatUnread(ctx: Ctx): Promise<number> {
  const [row] = await query<{ n: number }>(
    `select count(*)::int as n from chat_message x join chat_member m on m.channel_id = x.channel_id and m.user_id = $2 join chat_channel c on c.id = x.channel_id
      where x.agency_id = $1 and x.deleted_at is null and x.user_id <> $2 and c.archived_at is null and m.muted = false and x.created_at > coalesce(m.last_read_at, m.joined_at)`, [ctx.agency.id, ctx.user.id]);
  return row?.n ?? 0;
}
