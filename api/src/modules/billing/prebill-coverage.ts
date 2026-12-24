// The check before claims go out (ELIG-096): the service dates that no coverage check covers, and one step that asks for them all.
// A charge says so itself: the charge check holds it as "coverage not verified". One run per month of service, asked for that month's
// latest date, so a payer that answers by the month covers all of its dates.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import type { Ctx } from '../../lib/context.js';
import { listRecords, visibleIds } from '../../platform/engine.js';

interface Waiting { id: string; member_id: string; service_date: string; member: string; payer: string }

/** Charges this person may see that wait for a check of the member's coverage. */
async function waiting(ctx: Ctx): Promise<Waiting[]> {
  const held = await query<{ id: string }>(
    `select id from o_service_line where agency_id = $1 and deleted_at is null and status = 'held' and 'coverage_not_verified' = any(hold_reasons) order by service_date desc limit 2000`, [ctx.agency.id]);
  // The rows themselves come from the engine, a page at a time, and only the waiting ones are asked for: their names and payers obey its rules.
  const mine = await visibleIds(ctx, 'service_line', held.map((h) => h.id)); const ids = held.map((h) => h.id).filter((id) => mine.has(id)); const rows: Waiting[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const open = await listRecords(ctx, 'service_line', { filters: [{ field: 'id', op: 'in', value: ids.slice(i, i + 100) }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 });
    for (const r of open.records) { const l = r._labels as Record<string, unknown> | undefined; rows.push({ id: String(r.id), member_id: String(r.member_id), service_date: String(r.service_date).slice(0, 10), member: String(l?.member_id ?? ''), payer: String(l?.payer_id ?? '') }); }
  }
  return rows;
}

/** One entry per month of service: who to ask about, and the date to ask for. */
export function byMonth(rows: Array<Pick<Waiting, 'member_id' | 'service_date'>>): Array<{ serviceDate: string; memberIds: string[] }> {
  const months = new Map<string, { serviceDate: string; members: Set<string> }>();
  for (const row of rows) {
    const key = row.service_date.slice(0, 7); const m = months.get(key) ?? { serviceDate: row.service_date, members: new Set<string>() };
    if (row.service_date > m.serviceDate) m.serviceDate = row.service_date;
    m.members.add(row.member_id); months.set(key, m);
  }
  return [...months.values()].sort((a, b) => b.serviceDate.localeCompare(a.serviceDate)).map((m) => ({ serviceDate: m.serviceDate, memberIds: [...m.members] }));
}

defineAction({
  name: 'count_charges_waiting_for_coverage', title: 'Count charges waiting for a coverage check', effect: 'read', permission: ['service_line.view'],
  description: 'The charges that wait because no coverage check covers their date of service: how many, for how many members, and each member, payer and date.',
  input: z.object({}),
  run: async (ctx) => { const rows = await waiting(ctx); return { charges: rows.length, members: new Set(rows.map((r) => r.member_id)).size, dates: rows.slice(0, 500) }; },
});

defineAction({
  name: 'check_coverage_of_waiting_charges', title: 'Check coverage for waiting charges', effect: 'final', permission: ['eligibility.run'],
  description: 'Asks the payers about every member whose charge waits for a coverage check, one run for each month of service.',
  input: z.object({}),
  run: async (ctx) => {
    const groups = byMonth(await waiting(ctx)); const { createBatch } = await import('../eligibility/service.js'); const batches: string[] = [];
    for (const g of groups) batches.push(String((await createBatch(ctx, { kind: 'members', memberIds: g.memberIds, serviceDate: g.serviceDate })).id));
    return { batches, members: groups.reduce((n, g) => n + g.memberIds.length, 0) };
  },
});
