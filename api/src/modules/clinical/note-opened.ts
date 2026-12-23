// Which of a session's notes the signer has not opened since the session made them: nothing is signed unread (CLIN-067).
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';

export async function unopened(ctx: Ctx, sessionId: string, noteIds: string[]): Promise<string[]> {
  if (!noteIds.length) return [];
  const seen = await query<{ id: string }>(
    `select distinct a.record_id as id from audit_log a join o_group_session s on s.agency_id = a.agency_id and s.id = $3
      where a.agency_id = $1 and a.user_id = $2 and a.action = 'view' and a.object = 'note' and a.record_id = any($4::text[]) and a.at >= coalesce(s.notes_created_at, s.created_at)`,
    [ctx.agency.id, ctx.user.id, sessionId, noteIds]);
  const opened = new Set(seen.map((r) => String(r.id)));
  return noteIds.filter((id) => !opened.has(id));
}
