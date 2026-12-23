// The page "Setup history" and putting an earlier state back.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { permissionOfKind, restoreSetup, setupItem, type SetupChangeRow } from '../../platform/setup-history.js';

export interface HistoryFilter { kind?: string | null; item?: string | null; user_id?: string | null; from?: string | null; to?: string | null; q?: string | null }
/** The lines this person may see: those of the kinds they may change. */
async function where(ctx: Ctx, f: HistoryFilter): Promise<{ sql: string; params: unknown[]; kinds: string[] }> {
  const all = (await query<{ kind: string }>(`select distinct kind from setup_change where agency_id = $1 order by kind`, [ctx.agency.id])).map((r) => r.kind); const kinds = all.filter((k) => ctx.can(permissionOfKind(k)));
  const params: unknown[] = [ctx.agency.id, kinds]; const parts = ['agency_id = $1', 'kind = any($2)']; const add = (sql: string, v: unknown) => { params.push(v); parts.push(sql.replaceAll('?', `$${params.length}`)); };
  if (f.kind) add('kind = ?', f.kind); if (f.item) add('item = ?', f.item); if (f.user_id) add('user_id = ?', f.user_id);
  if (f.from) add('agency_day(agency_id, at) >= ?::date', f.from); if (f.to) add('agency_day(agency_id, at) <= ?::date', f.to);
  if (f.q?.trim()) add(`(label ilike ? or note ilike ?)`, `%${f.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  return { sql: parts.join(' and '), params, kinds };
}
export const kindLabel = (kind: string) => setupItem(kind)?.label ?? kind.charAt(0).toUpperCase() + kind.slice(1).replace(/_/g, ' ');
export async function setupHistory(ctx: Ctx, f: HistoryFilter, page = 1, size = 50) {
  const w = await where(ctx, f);
  const [rows, [total], people] = await Promise.all([
    query<SetupChangeRow>(`select id, kind, item, label, number, before, after, note, source, user_id, user_name, at from setup_change where ${w.sql} order by at desc, number desc limit ${size} offset ${(page - 1) * size}`, w.params),
    query<{ n: number }>(`select count(*)::int as n from setup_change where ${w.sql}`, w.params),
    query<{ id: string; name: string }>(`select user_id as id, max(user_name) as name from setup_change where agency_id = $1 and kind = any($2) and user_id is not null group by user_id order by 2`, [ctx.agency.id, w.kinds]),
  ]);
  return { entries: rows.map((r) => ({ ...r, kind_label: kindLabel(r.kind), can_restore: Boolean(setupItem(r.kind)?.apply) })), total: total!.n, kinds: w.kinds.map((k) => ({ value: k, label: kindLabel(k) })), people };
}

const filters = {
  kind: z.string().max(60).nullish().describe('Only one kind of setup, such as field or layout.'), item: z.string().max(200).nullish().describe('Only one item, by its key.'), user_id: z.string().max(80).nullish().describe('Only changes by this person.'),
  from: z.iso.date().nullish().describe('First day.'), to: z.iso.date().nullish().describe('Last day.'), q: z.string().max(100).nullish().describe('Words in the name or the note.'),
};
defineAction({
  name: 'list_setup_changes', title: 'View setup history', effect: 'read', permission: [], description: 'What was changed in the agency’s setup: which item, the state before and after, who and when. Shows the kinds of setup the person may change.',
  input: z.object({ ...filters, page: z.number().int().min(1).default(1).describe('Page of 50 changes.') }),
  run: (ctx, i) => setupHistory(ctx, i, i.page),
});
defineAction({
  name: 'restore_setup_change', title: 'Restore earlier setup', effect: 'final', permission: [], description: 'Puts one setup item back as it was before a change, or as it was after it. Later changes to the same item are replaced. Needs the permission that changing the item needs.',
  input: z.object({ change_id: z.uuid().describe('The change, from list_setup_changes.'), state: z.enum(['before', 'after']).describe('before: take this change back. after: return to the version it made.') }),
  run: (ctx, i) => restoreSetup(ctx, i.change_id, i.state),
});
