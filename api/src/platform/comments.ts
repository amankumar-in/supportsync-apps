// What people say to each other under a note on a record: replies, reactions, "resolved", and the earlier wording of a note that was changed.
// Precedents: Slack threads (reply, react), Notion comments (resolve, reopen).
import { z } from 'zod';
import { registerDdl } from './ddl.js';
import { transaction, query } from '../db/client.js';
import { now } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { notify, registerNotificationEvent } from '../modules/messaging/notify.js';
import { defineAction } from './actions.js';
import { getRecord, visibleIds } from './engine.js';
import type { RecordRow } from './types.js';

registerDdl(
  `alter table activity add column if not exists parent_id uuid references activity(id) on delete cascade, add column if not exists edited_at timestamptz, add column if not exists resolved_at timestamptz, add column if not exists resolved_by text`,
  `create index if not exists activity_parent_idx on activity (parent_id) where parent_id is not null`,
  // Every wording a note had before it was changed. Only added, and read by whoever may read the note.
  `create table if not exists activity_version (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, activity_id uuid not null references activity(id) on delete cascade, object text not null, record_id uuid not null, subject text, body text, user_id text, replaced_at timestamptz not null)`,
  `create index if not exists activity_version_idx on activity_version (activity_id, replaced_at desc)`,
);
registerNotificationEvent({ key: 'record.reply', group: 'Records', label: 'Someone replies to a note of mine', defaults: { push: true } });

/** The reactions a note, a reply or a task comment can carry. */
export const REACTIONS = ['👍', '❤️', '🎉', '👀', '✅'] as const;

interface Row { id: string; object: string; record_id: string; parent_id: string | null; type: string; subject: string | null; body: string | null; user_id: string | null; meta: Record<string, unknown> | null; resolved_at: Date | null }
/** The entry, for people who may open its record. */
export async function entryFor(ctx: Ctx, id: string): Promise<{ entry: Row; record: RecordRow }> {
  const [entry] = await query<Row>(`select id, object, record_id, parent_id, type, subject, body, user_id, meta, resolved_at from activity where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agency.id]);
  if (!entry) throw notFound('Note'); return { entry, record: await getRecord(ctx, entry.object, entry.record_id) };
}

/** The note a reply belongs under. A reply to a reply stands under the same note, as in Slack. */
export async function parentOf(ctx: Ctx, id: string, object: string, recordId: string): Promise<string> {
  const { entry } = await entryFor(ctx, id); if (entry.object !== object || entry.record_id !== recordId) throw badRequest('The note belongs to another record.');
  if (['stage_change', 'form'].includes(entry.type)) throw badRequest('Only a note or a logged contact takes replies.'); return entry.parent_id ?? entry.id;
}

/** Tells the writer of the note and whoever answered before, once each. The notice says nothing of what was written. */
export async function tellReplied(ctx: Ctx, parentId: string, label: string, record: RecordRow, object: string, told: string[] = []): Promise<void> {
  const people = await query<{ user_id: string }>(`select distinct user_id from activity where agency_id = $1 and (id = $2 or parent_id = $2) and user_id is not null and deleted_at is null`, [ctx.agency.id, parentId]);
  const { ctxForUser } = await import('../modules/reports/store.js');
  for (const { user_id: id } of people) {
    if (id === ctx.user.id || told.includes(id)) continue; const theirs = await ctxForUser(ctx.agency.id, id);
    if (!theirs?.can(`${object}.view`) || !(await visibleIds(theirs, object, [record.id])).has(record.id)) continue;
    await notify(ctx.agency.id, id, { event: 'record.reply', kind: 'message', title: `${ctx.user.name} replied to a note`, body: `${label}: ${String(record._name ?? record.number ?? '')}`, link: `/o/${object}/${record.id}` });
  }
}

/** Puts under each entry what was answered, and says whether it was changed or resolved. */
export async function withReplies<T extends { id?: string }>(ctx: Ctx, entries: T[]): Promise<T[]> {
  const uuid = /^[0-9a-f-]{36}$/; const ids = entries.map((e) => e.id ?? '').filter((id) => uuid.test(id)); if (!ids.length) return entries;
  const facts = new Map((await query<{ id: string; edited_at: Date | null; resolved_at: Date | null; resolved_by_name: string | null }>(`select a.id, a.edited_at, a.resolved_at, u.name as resolved_by_name from activity a left join "user" u on u.id = a.resolved_by where a.agency_id = $1 and a.id = any($2::uuid[]) and (a.edited_at is not null or a.resolved_at is not null)`, [ctx.agency.id, ids])).map((f) => [f.id, f]));
  const replies = await query<{ id: string; parent_id: string }>(
    `select a.id, a.parent_id, a.type, a.subject, a.body, a.meta, a.pinned, a.occurred_at, a.user_id, u.name as user_name, a.created_at, a.updated_at, a.edited_at from activity a left join "user" u on u.id = a.user_id
      where a.agency_id = $1 and a.parent_id = any($2::uuid[]) and a.deleted_at is null order by a.occurred_at, a.created_at`, [ctx.agency.id, ids]);
  return entries.map((e) => { const f = facts.get(e.id ?? ''); const mine = replies.filter((r) => r.parent_id === e.id); return f || mine.length ? { ...e, ...(f ?? {}), replies: mine } : e; });
}

/** Keeps the wording a note had, before it gets another. */
export const keepVersion = (ctx: Ctx, entry: Pick<Row, 'id' | 'object' | 'record_id' | 'subject' | 'body' | 'user_id'>) =>
  query(`insert into activity_version (agency_id, activity_id, object, record_id, subject, body, user_id, replaced_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, entry.id, entry.object, entry.record_id, entry.subject, entry.body, entry.user_id, now()]);

export async function react(ctx: Ctx, id: string, emoji: (typeof REACTIONS)[number]): Promise<{ on: boolean }> {
  await entryFor(ctx, id);
  // Two people may react at the same moment: the row is held while the names are read and written.
  return transaction(async (q) => {
    const [row] = await q<{ meta: { reactions?: Record<string, string[]> } | null }>(`select meta from activity where id = $1 and agency_id = $2 for update`, [id, ctx.agency.id]);
    const all = { ...(row?.meta?.reactions ?? {}) }; const had = all[emoji] ?? []; const on = !had.includes(ctx.user.id);
    all[emoji] = on ? [...had, ctx.user.id] : had.filter((x) => x !== ctx.user.id); if (!all[emoji]!.length) delete all[emoji];
    await q(`update activity set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('reactions', $3::jsonb) where id = $1 and agency_id = $2`, [id, ctx.agency.id, JSON.stringify(all)]); return { on };
  });
}

const one = { entry_id: z.uuid().describe('The note, the reply or the comment') };
defineAction({ name: 'react_to_note', title: 'React to a note', effect: 'change', permission: [], description: 'Adds or takes back your reaction on a note or a reply on a record.', input: z.object({ ...one, emoji: z.enum(REACTIONS).describe('The reaction') }), run: (ctx, i) => react(ctx, i.entry_id, i.emoji) });
defineAction({
  name: 'resolve_note', title: 'Resolve or reopen a note', effect: 'change', permission: [], description: 'Marks what was discussed under a note as resolved, or opens it again.',
  input: z.object({ ...one, resolved: z.boolean().describe('True resolves, false opens it again') }),
  run: async (ctx, i) => {
    const { entry } = await entryFor(ctx, i.entry_id); if (!ctx.can(`${entry.object}.edit`)) throw forbidden(); if (entry.parent_id) throw badRequest('Resolve the note, not one of its replies.');
    await query(`update activity set resolved_at = $3, resolved_by = $4, updated_at = $5 where id = $1 and agency_id = $2`, [entry.id, ctx.agency.id, i.resolved ? now() : null, i.resolved ? ctx.user.id : null, now()]); return { ok: true };
  },
});
defineAction({
  name: 'list_wording_versions', title: 'Earlier wording of a note', effect: 'read', permission: [], description: 'What a note or a reply said before it was changed, newest first.', input: z.object(one),
  run: async (ctx, i) => { const { entry } = await entryFor(ctx, i.entry_id); return { versions: await query(`select id, subject, body, replaced_at from activity_version where agency_id = $1 and activity_id = $2 order by replaced_at desc`, [ctx.agency.id, entry.id]) }; },
});
