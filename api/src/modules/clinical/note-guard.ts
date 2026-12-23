// What the note record itself refuses, whichever way a draft is changed: a note about a member stands on one episode
// when the member has an open one (CLIN-023), and a frozen draft takes no change until it is signed or reopened (CLIN-084).
// Only the database is used here, because the record definition imports this.
import { badRequest } from '../../lib/errors.js';
import type { HookContext } from '../../platform/types.js';

type Row = Record<string, unknown>;

export const frozenMessage = 'This note was not signed in time and is frozen. Sign it, or ask a supervisor to reopen it.';

export async function guardDraft(ctx: HookContext, next: Row, existing: Row | null): Promise<void> {
  if (existing && String(existing.status ?? 'draft') !== 'draft') return;
  if (existing?.frozen_at) throw badRequest(frozenMessage);
  const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
  const memberId = value('member_id');
  if (typeof memberId !== 'string' || value('episode_id')) return;
  const [open] = await ctx.query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' limit 1`, [ctx.agencyId, memberId]);
  if (open) throw badRequest('Episode is required. The member has an open episode.');
}
