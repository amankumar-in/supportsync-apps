// What a role without clinical records reads of work about a member: that it is there, never what it says about their care.
// The words stay with whoever does the task or made it.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { registerPresenter } from '../../platform/engine.js';

/** Where the words of a task are about money, dates or calling, or were typed by a person. Every other source writes what the care is. */
const PLAIN_SOURCES = new Set(['', 'person', 'automation', 'Billing', 'Authorization', 'authorization', 'Referrals', 'Calendar']);
const NEUTRAL = 'Clinical task';

registerPresenter('task', async (ctx, records) => {
  if (ctx.can('note.view')) return;
  for (const r of records) {
    if (!r.member_id || r.assignee_id === ctx.user.id || r.created_by === ctx.user.id || PLAIN_SOURCES.has(String(r.source ?? ''))) continue;
    for (const key of ['subject', '_name'] as const) if (r[key]) r[key] = NEUTRAL;
    for (const key of ['description', 'description_rich'] as const) if (r[key]) r[key] = null;
  }
});
/** A search matches the words of a task, so those a person may not read are not found by it either. */
export async function wordsFindable(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  if (ctx.can('note.view') || !ids.length) return new Set(ids);
  const rows = await query<{ id: string }>(`select id from o_task where agency_id = $1 and id = any($2::uuid[]) and (member_id is null or assignee_id = $3 or created_by = $3 or coalesce(source, '') = any($4::text[]))`, [ctx.agency.id, ids, ctx.user.id, [...PLAIN_SOURCES]]);
  return new Set(rows.map((r) => r.id));
}
// The next step of a case is the words of a task.
registerPresenter('episode', async (ctx, records) => { if (!ctx.can('note.view')) for (const r of records) if (r.next_task) r.next_task = 'Open task'; });
registerPresenter('outreach_attempt', async (ctx, records) => {
  if (!ctx.can('note.view')) for (const r of records) if (r.comment) r.comment = null;
});
