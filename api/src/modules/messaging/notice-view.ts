// What the notification centre shows with a notice (TELE-205 to 207, 209): the rule that made it, and only the notices whose
// record this person may still open. Rules decide all of it; no AI has a part. Precedent: Asana Inbox.
import { query } from '../../db/client.js';
import { visibleIds } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { Ctx } from '../../lib/context.js';
import { notificationEvents } from './notify.js';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** The record a notice opens, when its link names one. */
export function recordOf(link: string | null): { object: string; id: string } | null {
  const task = new RegExp(`^/tasks\\?task=(${UUID})`).exec(link ?? ''); if (task) return { object: 'task', id: task[1]! };
  const record = new RegExp(`^/o/([a-z_]+)/(${UUID})`).exec(link ?? ''); return record ? { object: record[1]!, id: record[2]! } : null;
}

/** Leaves out, without a word, what the person may no longer open: judged now, not when the notice was made. */
export async function stillOpen<T extends { link: string | null }>(ctx: Ctx, items: T[]): Promise<T[]> {
  const by = new Map<string, string[]>(); for (const i of items) { const r = recordOf(i.link); if (r && getObject(r.object)) by.set(r.object, [...(by.get(r.object) ?? []), r.id]); }
  const open = new Map<string, Set<string>>(); for (const [object, ids] of by) open.set(object, ctx.can(`${object}.view`) ? await visibleIds(ctx, object, [...new Set(ids)]) : new Set());
  return items.filter((i) => { const r = recordOf(i.link); return !r || !open.has(r.object) || open.get(r.object)!.has(r.id); });
}

/** The rule behind a notice: its ID and its fixed words, the same with AI off. */
export const ruleOf = (event: string | null): { id: string; label: string } => { const key = event ?? 'general'; const known = notificationEvents().find((e) => e.key === key); return { id: key, label: known?.label ?? notificationEvents().find((e) => e.key === 'general')!.label }; };

/** Urgent first, then the earliest due date of the task behind a notice, then the newest. */
export async function inOrder<T extends { link: string | null; severity: string | null; created_at: unknown }>(agencyId: string, items: T[]): Promise<T[]> {
  const tasks = items.map((i) => recordOf(i.link)).filter((r) => r?.object === 'task').map((r) => r!.id);
  const due = new Map(tasks.length ? (await query<{ id: string; due: string | null }>(`select id::text, due_date::text as due from o_task where agency_id = $1 and id = any($2::uuid[])`, [agencyId, tasks])).map((t) => [t.id, t.due]) : []);
  const key = (i: T) => `${i.severity === 'urgent' ? 0 : 1} ${due.get(recordOf(i.link)?.id ?? '') ?? '9999-99-99'}`;
  return [...items].sort((a, b) => key(a).localeCompare(key(b)) || new Date(b.created_at as string).getTime() - new Date(a.created_at as string).getTime());
}
