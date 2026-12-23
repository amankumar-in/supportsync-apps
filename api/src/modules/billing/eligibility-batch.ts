// Batch eligibility from billing: checks coverage (X12 270/271, run by the eligibility module) for every member with
// unbilled charges, or with charges in a date range, so held charges clear before claims are built. It can run on a
// schedule. Members whose check got no answer stay on the billing work queues ("Eligibility checks with no answer").
// Follows the benchmark EHR's batch eligibility and its automated batch eligibility process (parity M-122, M-123).
import { query } from '../../db/client.js';
import { mine } from './access.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import type { RecordRow } from '../../platform/types.js';
import { answerCovers } from '../eligibility/order.js';
import { createBatch } from '../eligibility/service.js';
import { billingSettings, saveBillingSettings, today } from './store.js';

export interface UnbilledEligibilityInput { from?: string | null; to?: string | null; payerId?: string | null }

/** Starts one eligibility batch per service month (or per day, when the agency counts checks on the same day only). */
export async function startUnbilledEligibility(ctx: Ctx, input: UnbilledEligibilityInput = {}, options: { system?: boolean } = {}): Promise<{ batches: RecordRow[]; members: number }> {
  const settings = billingSettings(ctx);
  const params: unknown[] = [ctx.agency.id];
  const where = [`agency_id = $1`, `deleted_at is null`, `status in ('ready', 'held', 'encounter_only')`, `claim_id is null`];
  if (input.from) { params.push(input.from); where.push(`service_date >= $${params.length}`); }
  if (input.to) { params.push(input.to); where.push(`service_date <= $${params.length}`); }
  if (input.payerId) { params.push(input.payerId); where.push(`payer_id = $${params.length}`); }
  if (!options.system) where.push(mine(ctx, 'service_line', 'o_service_line.id', params));
  const found = await query<{ member_id: string; service_date: string }>(`select distinct member_id, service_date::text from o_service_line where ${where.join(' and ')} order by service_date`, params);
  if (!found.length) throw badRequest(input.from || input.to ? 'No unbilled charges in that period.' : 'There are no unbilled charges, so there is no one to check.');
  // When each date of service needs its own answer, the last unanswered date of a member's month is asked: the payer's dates in that answer usually cover the earlier ones.
  if (settings.eligibilityWindow === 'service_date') {
    const checks = await query<{ member_id: string; service_date: string; coverage_start: string | null; coverage_end: string | null }>(`select member_id, service_date::text, coverage_start::text, coverage_end::text from o_eligibility_check where agency_id = $1 and deleted_at is null and active is not null and test_check is not true and member_id = any($2::uuid[]) ${input.payerId ? 'and payer_id = $3' : ''}`, [ctx.agency.id, [...new Set(found.map((f) => f.member_id))], ...(input.payerId ? [input.payerId] : [])]);
    const last = new Map<string, { member_id: string; service_date: string }>();
    for (const f of found) if (!checks.some((c) => c.member_id === f.member_id && answerCovers(c, f.service_date))) last.set(`${f.member_id}:${f.service_date.slice(0, 7)}`, f);
    if (!last.size) throw badRequest('Every unbilled date of service already has an eligibility answer.');
    found.splice(0, found.length, ...last.values());
  }
  const key = (d: string) => (settings.eligibilityWindow === 'same_month' ? d.slice(0, 7) : d);
  const groups = new Map<string, { date: string; members: Set<string> }>();
  for (const f of found) {
    const g = groups.get(key(f.service_date)) ?? { date: f.service_date, members: new Set<string>() };
    g.members.add(f.member_id);
    groups.set(key(f.service_date), g);
  }
  const batches: RecordRow[] = [];
  for (const [k, g] of groups) {
    batches.push(await createBatch(ctx, { kind: 'members', memberIds: [...g.members], serviceDate: g.date, payerId: input.payerId ?? null, title: `Billing: unbilled charges, ${settings.eligibilityWindow === 'same_month' ? `services in ${k}` : k}` }, { system: options.system }));
  }
  return { batches, members: new Set(found.map((f) => f.member_id)).size };
}

/** Runs the scheduled check when it is due (daily or weekly), and records when it ran. Called by the billing job. */
export async function runScheduledUnbilledEligibility(ctx: Ctx): Promise<boolean> {
  const s = billingSettings(ctx);
  if (s.unbilledEligibility === 'off') return false;
  const last = s.unbilledEligibilityLastRun ? Date.parse(s.unbilledEligibilityLastRun) : 0;
  const every = s.unbilledEligibility === 'weekly' ? 7 * 86400000 : 86400000;
  if (now().getTime() - last < every - 3600000) return false;
  try { await startUnbilledEligibility(ctx, {}, { system: true }); } catch { /* nothing unbilled: nothing to do */ }
  await saveBillingSettings(ctx, { unbilledEligibilityLastRun: now().toISOString() });
  return true;
}

/** Members whose eligibility check in a billing batch got no answer, for the work queue. */
export async function eligibilityNoAnswer(ctx: Ctx): Promise<{ count: number; oldest: string | null }> {
  const [row] = await query<{ count: number; oldest: string | null }>(
    `select count(distinct (i->>'member_id'))::int as count, agency_day($1, min(b.created_at))::text as oldest
       from o_eligibility_batch b, jsonb_array_elements(coalesce(b.items, '[]'::jsonb)) i
      where b.agency_id = $1 and b.deleted_at is null and b.title like 'Billing:%' and i->>'state' = 'failed' and agency_day(b.agency_id, b.created_at) > $2::date - 45`,
    [ctx.agency.id, today(ctx)],
  );
  return row ?? { count: 0, oldest: null };
}
