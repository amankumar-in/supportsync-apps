// Whose step a deadline reminder is about. The stored notice holds no name (notices never do); it is read here, for the person looking, and only of a case and a member they may open.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { visibleIds } from '../../platform/engine.js';

export async function reminderWho<T extends { kind: string; link: string | null; read_at: unknown }>(ctx: Ctx, items: T[]): Promise<Array<T & { who?: { first_name: string; last_name: string } }>> {
  const caseOf = (n: T) => (n.kind === 'reminder' && !n.read_at ? /^\/o\/episode\/([0-9a-f-]{36})/.exec(n.link ?? '')?.[1] : undefined);
  const ids = [...new Set(items.map(caseOf).filter((id): id is string => Boolean(id)))];
  if (!ids.length || !ctx.can('episode.view') || !ctx.can('member.view')) return items;
  const cases = await visibleIds(ctx, 'episode', ids); if (!cases.size) return items;
  const rows = await query<{ episode_id: string; member_id: string; first_name: string; last_name: string }>(
    `select e.id as episode_id, m.id as member_id, coalesce(m.preferred_name, m.first_name) as first_name, m.last_name from o_episode e join o_member m on m.id = e.member_id and m.agency_id = e.agency_id where e.agency_id = $1 and e.id = any($2::uuid[])`, [ctx.agency.id, [...cases]]);
  const members = await visibleIds(ctx, 'member', rows.map((r) => r.member_id));
  return items.map((n) => { const r = rows.find((x) => x.episode_id === caseOf(n) && members.has(x.member_id)); return r ? { ...n, who: { first_name: r.first_name, last_name: r.last_name } } : n; });
}
