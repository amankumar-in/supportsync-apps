// How long a record has stood in its stage, every stage it went through, and what a board card says: the last contact, what is planned
// next, and whether nothing has happened for longer than the stage allows.
import { taskSeenSql } from '../tasks/sensitive.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday, dayOfValue } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, picklistOptions, resolveObject, visibleIds } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { stageCategory } from '../../platform/stages.js';

defineAction({ name: 'get_stage_history', title: 'Get stage history', effect: 'read', permission: [], description: 'Every stage a record went through, how many days it stood in each, and who moved it.', input: z.object({ object: z.string().max(40).describe('Type of the record'), record_id: z.uuid().describe('The record') }), run: (ctx, i) => stageHistory(ctx, i.object, i.record_id) });
defineAction({ name: 'get_board_facts', title: 'Get board card facts', effect: 'read', permission: [], description: 'For records in stages: the last contact, the next planned task, days in the stage, and whether nothing has happened for too long.', input: z.object({ object: z.string().max(40).describe('Type of the records'), record_ids: z.array(z.uuid()).max(500).describe('The records') }),
  run: async (ctx, i) => { if (!ctx.can(`${i.object}.view`)) throw forbidden(); return { cards: await boardFacts(ctx, i.object, i.record_ids) }; } });

const DAY = 86_400_000; const days = (from: Date | string, to: Date | string) => Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / DAY));

export async function stageHistory(ctx: Ctx, object: string, id: string) {
  const record = await getRecord(ctx, object, id); const def = (await resolveObject(ctx.agency.id, object)).base;
  if (!def.stageField) return { steps: [] };
  const moves = await query<{ at: Date; from: string | null; to: string | null; by: string | null }>(
    `select a.occurred_at as at, a.meta->>'from' as from, a.meta->>'to' as to, u.name as by from activity a left join "user" u on u.id = a.user_id where a.agency_id = $1 and a.object = $2 and a.record_id = $3 and a.type = 'stage_change' and a.deleted_at is null order by a.occurred_at, a.created_at`, [ctx.agency.id, object, id]);
  const start = new Date(String(record.created_at)); const first = moves[0]?.from ?? (record[def.stageField] as string | null);
  const points = [{ stage: first, at: start, by: null as string | null }, ...moves.map((m) => ({ stage: m.to, at: m.at, by: m.by }))];
  return { steps: points.map((p, i) => ({ stage: p.stage, from: p.at.toISOString(), until: points[i + 1]?.at.toISOString() ?? null, days: days(p.at, points[i + 1]?.at ?? now()), by: p.by })).reverse() };
}

export interface CardFacts { last: string | null; next: { subject: string; on: string | null; overdue: boolean } | null; days_in_stage: number; quiet_days: number; stale: boolean; /** A new lead that nobody answered in time. */ late?: boolean }
export async function boardFacts(ctx: Ctx, object: string, asked: string[]): Promise<Record<string, CardFacts>> {
  const def = (await resolveObject(ctx.agency.id, object)); const base = def.base; const link = base.related?.find((r) => r.object === 'task')?.field;
  if (!base.stageField) return {};
  const ids = [...(await visibleIds(ctx, object, asked.slice(0, 500)))]; if (!ids.length) return {};
  const stages = await picklistOptions(ctx.agency.id, def.fieldMap.get(base.stageField)!.picklist!); const today = agencyToday(ctx);
  const rows = await query<{ id: string; stage: string | null; created_at: Date; moved: Date | null; last: Date | null }>(
    `select t.id, t."${base.stageField}" as stage, t.created_at, max(a.occurred_at) filter (where a.type = 'stage_change') as moved, max(a.occurred_at) filter (where a.type <> 'stage_change' and a.occurred_at <= $4) as last
       from ${tableOf(base)} t left join activity a on a.agency_id = t.agency_id and a.object = $3 and a.record_id = t.id and a.deleted_at is null where t.agency_id = $1 and t.id = any($2::uuid[]) group by t.id`, [ctx.agency.id, ids, object, now()]);
  const late = object === 'lead' ? new Set((await query<{ id: string }>(`select id from o_lead where agency_id = $1 and id = any($2::uuid[]) and status = 'new' and first_response_at is null and response_due_at < $3`, [ctx.agency.id, ids, now()])).map((l) => l.id)) : null;
  const taskArgs: unknown[] = [ctx.agency.id, ids];
  const next = link && ctx.can('task.view') ? await query<{ record: string; subject: string; due: string | null }>(
    `select distinct on (k."${link}") k."${link}" as record, k.subject, to_char(k.due_date, 'YYYY-MM-DD') as due from o_task k where k.agency_id = $1 and k."${link}" = any($2::uuid[]) and k.deleted_at is null and k.status not in ('done', 'cancelled') and ${taskSeenSql(ctx, 'k', (v) => `$${taskArgs.push(v)}`)} order by k."${link}", k.due_date nulls last`, taskArgs) : [];
  return Object.fromEntries(rows.map((r) => {
    const stage = stages.find((s) => s.value === r.stage); const since = r.moved ?? r.created_at; const touched = [r.last, since].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0]!;
    const quiet = days(touched, now()); const n = next.find((x) => x.record === r.id);
    return [r.id, { last: r.last ? dayOfValue(ctx.agency.timezone, r.last) : null, next: n ? { subject: n.subject, on: n.due, overdue: Boolean(n.due && n.due < today) } : null, days_in_stage: days(since, now()), quiet_days: quiet, stale: Boolean(stage?.stale_days && stageCategory(stage) === 'open' && quiet >= stage.stale_days), ...(late?.has(r.id) ? { late: true } : {}) }];
  }));
}
