// What a task may link to and who may be on it, checked on every save (requirements 07).
import { badRequest } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { refuseOutsider } from './access.js';

const LINK_FIELDS = ['member_id', 'episode_id', 'referral_id', 'lead_id', 'contact_id', 'opportunity_id'];
const day = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 10) : v instanceof Date ? v.toISOString().slice(0, 10) : null);

export async function checkTaskLinks(ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]) ?? null;
  const changed = (key: string) => next[key] !== undefined && (next[key] ?? null) !== (existing?.[key] ?? null);

  // A task cannot sit under itself or wait on itself, directly or through other tasks.
  for (const [field, words] of [['parent_task_id', 'A task cannot be part of itself.'], ['blocked_by_id', 'Two tasks cannot wait on each other.']] as const) {
    if (!existing || !changed(field)) continue;
    let at = next[field] as string | null;
    for (let step = 0; at && step < 50; step++) {
      if (at === existing.id) throw fieldError(field, words);
      const [row] = await ctx.query<Record<string, string | null>>(`select ${field} from o_task where agency_id = $1 and id = $2`, [ctx.agencyId, at]);
      at = row?.[field] ?? null;
    }
  }
  // The software's own tasks come with the people its rules chose. Tasks brought back or in by an import keep who had
  // them: the care team they are checked against may not be loaded yet.
  if (ctx.system || ctx.quiet) return;

  if (changed('start_date') || changed('due_date')) {
    const start = day(value('start_date')); const due = day(value('due_date'));
    if (start && due && start > due) throw fieldError(changed('start_date') ? 'start_date' : 'due_date', 'The start date is after the due date.');
  }
  if (changed('watcher_ids') && Array.isArray(next.watcher_ids) && next.watcher_ids.length) {
    const known = await ctx.query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [ctx.agencyId, next.watcher_ids]);
    const before = new Set(Array.isArray(existing?.watcher_ids) ? (existing.watcher_ids as string[]) : []);
    if ((next.watcher_ids as string[]).some((id) => !before.has(id) && !known.some((k) => k.user_id === id))) throw badRequest('Followers must be people in the agency.');
  }
  const links = Object.fromEntries(LINK_FIELDS.map((key) => [key, value(key)]));
  const relinked = LINK_FIELDS.some(changed);
  for (const field of ['assignee_id', 'backup_assignee_id'] as const) {
    const person = value(field);
    if (typeof person === 'string' && person && (!existing || relinked || changed(field))) await refuseOutsider(ctx.agencyId, person, links, field);
  }
}
