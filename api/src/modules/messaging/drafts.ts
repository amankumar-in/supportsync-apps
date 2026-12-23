// What somebody is still writing. It saves itself, waits on every computer, and can be shared so that a teammate finishes it.
// Precedent: Front drafts (private until shared; a shared one shows who changed it last).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, HttpError, notFound } from '../../lib/errors.js';
import { cleanDoc, docText } from './rich-text.js';
import { addParticipant, threadFor, visibleSql } from './service.js';
import { notify } from './notify.js';

export interface DraftRow { id: string; agency_id: string; thread_id: string | null; user_id: string; shared: boolean; content: Record<string, unknown>; preview: string | null; version: number; updated_by: string | null; updated_at: Date }
export interface DraftInput { id?: string | null; threadId?: string | null; content: Record<string, unknown>; version?: number | null; shared?: boolean }

const mayOpen = async (ctx: Ctx, id: string): Promise<DraftRow> => {
  const [row] = await query<DraftRow>(`select * from msg_draft where id = $1 and agency_id = $2`, [id, ctx.agency.id]); if (!row) throw notFound('Draft');
  if (row.user_id !== ctx.user.id) { if (!row.shared || !row.thread_id) throw notFound('Draft'); await threadFor(ctx, row.thread_id, 'edit'); }
  return row;
};
const previewOf = (content: Record<string, unknown>) => { const doc = cleanDoc(content.doc); return (doc ? docText(doc) : String(content.body ?? '')).replace(/\s+/g, ' ').trim().slice(0, 140) || null; };

export async function saveDraft(ctx: Ctx, input: DraftInput): Promise<Pick<DraftRow, 'id' | 'version' | 'updated_at' | 'shared'>> {
  if (!ctx.can('conversation.edit')) throw forbidden('Your role cannot write in conversations.');
  const at = now(); const content = JSON.stringify(input.content); const preview = previewOf(input.content);
  if (input.id) {
    const row = await mayOpen(ctx, input.id);
    // Two people in a shared draft: the later one sees that it changed instead of writing over it.
    const [saved] = await query<DraftRow>(`update msg_draft set content = $2, preview = $3, version = version + 1, updated_by = $4, updated_at = $5, shared = $6 where id = $1 and ($7::int is null or version = $7) returning *`,
      [row.id, content, preview, ctx.user.id, at, row.user_id === ctx.user.id ? input.shared ?? row.shared : row.shared, input.version ?? null]);
    if (!saved) throw new HttpError(409, 'draft_changed', 'This draft was changed in another window. Open it again to see the newest words.');
    if (saved.shared && !row.shared && row.thread_id) await tellTeam(ctx, row.thread_id);
    return saved;
  }
  if (input.threadId) await threadFor(ctx, input.threadId, 'edit');
  const [saved] = await query<DraftRow>(
    `insert into msg_draft (agency_id, thread_id, user_id, shared, content, preview, updated_by, updated_at, created_at) values ($1,$2,$3,$4,$5,$6,$3,$7,$7)
     ${input.threadId ? 'on conflict (thread_id, user_id) where thread_id is not null do update set content = excluded.content, preview = excluded.preview, version = msg_draft.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at' : ''} returning *`,
    [ctx.agency.id, input.threadId ?? null, ctx.user.id, input.shared ?? false, content, preview, at]);
  if (saved!.shared && input.threadId) await tellTeam(ctx, input.threadId);
  return saved!;
}
/** Whoever the conversation is with on our side hears that a shared draft waits. */
async function tellTeam(ctx: Ctx, threadId: string): Promise<void> {
  const thread = await threadFor(ctx, threadId); await addParticipant(ctx.agency.id, threadId, { userId: ctx.user.id });
  if (thread.assignee_id && thread.assignee_id !== ctx.user.id) await notify(ctx.agency.id, thread.assignee_id, { event: 'message.reply', kind: 'message', title: `${ctx.user.name} shared a draft: ${thread.subject}`, link: `/inbox?c=${threadId}` });
}

export async function removeDraft(ctx: Ctx, id: string): Promise<void> { const row = await mayOpen(ctx, id); await query(`delete from msg_draft where id = $1`, [row.id]); }

/** My drafts and the shared ones of conversations I can open, newest first. */
export async function listDrafts(ctx: Ctx) {
  const params: unknown[] = [ctx.agency.id, ctx.user.id]; const visible = visibleSql(ctx, params);
  return query(`select d.id, d.thread_id, d.preview, d.shared, d.content, d.version, d.updated_at, d.user_id = $2 as mine, u.name as user_name, t.subject, t.sensitive,
      (select name from msg_participant x where x.thread_id = t.id and x.kind <> 'staff' order by x.is_primary desc, x.created_at limit 1) as person_name
    from msg_draft d join "user" u on u.id = d.user_id left join o_conversation t on t.id = d.thread_id and t.deleted_at is null
    where d.agency_id = $1 and (d.user_id = $2 or d.shared) and (d.thread_id is null and d.user_id = $2 or t.id is not null and ${visible}) order by d.updated_at desc limit 200`, params);
}
