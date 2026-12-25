// Comments on a document of any kind: a file, a care plan or a note. One store, one way in: replies, people mentioned, a page or the words it is about,
// resolved or open again. A comment on a restricted document is as closed as the document (TAG_RECORDS in db/tags.ts). Precedent: comments in Google Docs and Drive.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, logFailure, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { notifyUsers } from '../scheduling/notify.js';
import { assertFileLevel, getDocument } from './files.js';
import { tellWatchers } from './folder-watch.js';

export const COMMENTED = ['document', 'care_plan', 'note'] as const;
export type Commented = (typeof COMMENTED)[number];
export interface Comment { id: string; parent_id: string | null; by_user: string; by_name: string; words: string; quote: string | null; page: number | null; created_at: Date; resolved_at: Date | null }

registerDdl(`create table if not exists doc_text_comment (id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, root_object text not null, root_id uuid not null, parent_id uuid, by_user text not null, by_name text not null, words text not null, quote text, created_at timestamptz not null, resolved_at timestamptz, resolved_by text, resolved_name text)`);
registerDdl(`alter table doc_text_comment add column if not exists page integer, add column if not exists mentions text[] not null default '{}'`, `create index if not exists doc_text_comment_root on doc_text_comment (agency_id, root_object, root_id)`);

const SEEN: Record<Exclude<Commented, 'document'>, (id: string) => string> = { care_plan: (id) => `/care-plans/${id}`, note: (id) => `/notes/${id}` };
/** The document, when this person may open it. For a file, also whether they may write a comment on it. */
async function opened(ctx: Ctx, object: Commented, id: string, writes: boolean): Promise<{ owners: string[]; link: string }> {
  if (object === 'document') { const doc = await getDocument(ctx, id); if (writes) await assertFileLevel(ctx, doc, 'commenter'); return { owners: [doc.owner_id ?? doc.created_by ?? ''], link: `/documents?doc=${id}&tab=comments` }; }
  const r = await getRecord(ctx, object, id); return { owners: [String(r.author_id ?? r.created_by ?? '')], link: SEEN[object](id) };
}

/** What stands on a document, oldest first. The caller has opened the document. */
export const commentsOn = (agencyId: string, object: string, id: string): Promise<Comment[]> => query<Comment>(
  `select id, parent_id, by_user, by_name, words, quote, page, created_at, resolved_at from doc_text_comment where agency_id = $1 and root_object = $2 and root_id = $3 order by created_at`, [agencyId, object, id]);
export async function commentsOf(ctx: Ctx, object: Commented, id: string): Promise<Comment[]> { await opened(ctx, object, id, false); return commentsOn(ctx.agency.id, object, id); }
/** Which of these IDs, as they stand on the marks in a text, are comments on file. */
export const knownComments = async (ctx: Ctx, object: Commented, id: string, marks: string[]): Promise<Set<string>> => new Set(marks.length ? (await query<{ id: string }>(`select id from doc_text_comment where agency_id = $1 and root_object = $2 and root_id = $3 and id::text = any($4::text[])`, [ctx.agency.id, object, id, marks])).map((x) => x.id) : []);

/** May this person comment here, and is the comment they answer still open? */
export async function assertCommented(ctx: Ctx, object: Commented, id: string, replyTo: string | null): Promise<void> {
  await opened(ctx, object, id, true); if (!replyTo) return;
  const c = (await commentsOn(ctx.agency.id, object, id)).find((x) => x.id === replyTo && !x.parent_id); if (!c) throw badRequest('Reply to a comment on this document.'); if (c.resolved_at) throw conflict('This comment is already resolved.');
}
export async function addComment(ctx: Ctx, i: { id: string; object: Commented; record_id: string; words: string; quote: string | null; page: number | null; reply_to: string | null; mentions: string[] }): Promise<void> {
  const { owners, link } = await opened(ctx, i.object, i.record_id, true);
  // A mention reaches only staff of this agency, and tells them nothing the link's own rules would not.
  const people = i.mentions.length ? (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [ctx.agency.id, i.mentions])).map((m) => m.user_id) : [];
  const thread = i.reply_to ? (await commentsOn(ctx.agency.id, i.object, i.record_id)).filter((c) => c.id === i.reply_to || c.parent_id === i.reply_to).map((c) => c.by_user) : owners;
  await query(`insert into doc_text_comment (id, agency_id, root_object, root_id, parent_id, by_user, by_name, words, quote, page, mentions, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`, [i.id, ctx.agency.id, i.object, i.record_id, i.reply_to, ctx.user.id, ctx.user.name, i.words, i.quote, i.page, people, now()]);
  if (i.object === 'document') await tellWatchers(ctx.agency.id, i.record_id, 'comment', { id: ctx.user.id, name: ctx.user.name }).catch(logFailure('Folder notices'));
  const told = new Set(people.filter((p) => p !== ctx.user.id)); const what = i.object === 'document' ? 'a document' : i.object === 'note' ? 'a note' : 'a care plan';
  await notifyUsers(ctx.agency.id, [...told], { kind: 'action', title: `${ctx.user.name} mentioned you on ${what}`, link });
  await notifyUsers(ctx.agency.id, [...new Set(thread)].filter((p) => p && p !== ctx.user.id && !told.has(p)), { kind: 'action', title: `${ctx.user.name} commented on ${what}`, link });
}
export async function resolveComment(ctx: Ctx, object: Commented, recordId: string, id: string, resolved: boolean): Promise<void> {
  await opened(ctx, object, recordId, true); const c = (await commentsOn(ctx.agency.id, object, recordId)).find((x) => x.id === id && !x.parent_id); if (!c) throw notFound('Comment');
  if (object !== 'document' && c.by_user !== ctx.user.id && !ctx.can(`${object}.edit`)) throw badRequest('Only the person who wrote it, or someone who may edit the document, resolves a comment.');
  await query(`update doc_text_comment set resolved_at = $3, resolved_by = $4, resolved_name = $5 where agency_id = $1 and id = $2 and (resolved_at is null) = $6`, [ctx.agency.id, id, ...(resolved ? [now(), ctx.user.id, ctx.user.name] : [null, null, null]), resolved]);
}
export const forgetComments = async (agencyId: string, object: Commented, id: string): Promise<void> => { await query(`delete from doc_text_comment where agency_id = $1 and root_object = $2 and root_id = $3`, [agencyId, object, id]); };

/** Comments on files had a store of their own. They move here once, with who wrote them, and the old rows go. What was written about a restricted care plan or note before its comments were closed with it is closed now. */
export async function joinComments(): Promise<void> {
  const [old] = await query<{ t: string | null }>(`select to_regclass('public.doc_comment')::text as t`);
  for (const g of await query<{ id: string }>(`select id from agency order by created_at`)) await inAgency(g.id, async () => {
    if (old?.t) await query(`with moved as (delete from doc_comment where agency_id = $1 returning *)
      insert into doc_text_comment (id, agency_id, root_object, root_id, parent_id, by_user, by_name, words, page, mentions, created_at, resolved_at, resolved_by, resolved_name)
      select m.id, m.agency_id, 'document', m.document_id, m.parent_id, m.created_by, coalesce(u.name, 'Unknown'), m.body, m.page, m.mentions, m.created_at, m.resolved_at, m.resolved_by, r.name from moved m left join "user" u on u.id = m.created_by left join "user" r on r.id = m.resolved_by
      on conflict (id) do nothing`, [g.id]);
    for (const table of ['doc_text_comment', 'doc_suggestion']) await query(`update ${table} set root_object = root_object where agency_id = $1 and sensitive_tags is null`, [g.id]);
  });
}
