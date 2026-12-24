// The latest eligibility check, defined once. Every place that says "the latest check" reads it here, so that a member's page, a hold, a gate and a form
// never give different answers. A check counts when it was run (it has its time), is no test, was not corrected by a later one and is not still waiting.
// A row without a time was never asked of a payer; Postgres would sort it first in "newest first".
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { updateRecord } from '../../platform/engine.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { statusLabels } from './changes.js';

/** The condition of a check that counts, for the alias of o_eligibility_check. */
export const finishedSql = (c: string): string => `${c}.deleted_at is null and ${c}.test_check is not true and ${c}.replaced_by_id is null and ${c}.run_at is not null and coalesce(${c}.status, 'pending') not in ('pending', 'queued')`;
/** Newest first. */
export const newestSql = (c: string): string => `${c}.run_at desc, ${c}.created_at desc`;


/**
 * "Last verified" on a coverage is a copy of its newest definite answer, written when the answer arrives. A copy can fall behind (an import, a script, a save that failed half way):
 * here it catches up with the checks on file, so the date beside a coverage is never older than the check listed under it. Returns how many coverages moved.
 */
export async function catchUpVerifications(ctx: Ctx): Promise<number> {
  // Rows that a script left without a time, a way or an answer say nothing, and a check cannot have been run later than now ("checked, in 2 hours").
  // At an agency with fictional records only both are taken out of the lists.
  if (isFictionalOnly(ctx.agency)) await query(`update o_eligibility_check set deleted_at = updated_at where agency_id = $1 and deleted_at is null
    and ((run_at is null and status is null and method is null and created_at < $2::timestamptz - interval '10 minutes') or run_at > $2::timestamptz + interval '10 minutes')`, [ctx.agency.id, now()]);
  const behind = await query<{ id: string; check_id: string; number: string; day: string; status: string; method: string | null }>(
    `select c.id, k.id as check_id, k.number, to_char(k.day, 'YYYY-MM-DD') as day, k.status, k.method from o_coverage c join lateral (
       select x.id, x.number, x.status, x.method, agency_day(x.agency_id, x.run_at) as day from o_eligibility_check x
        where x.agency_id = c.agency_id and x.member_id = c.member_id and x.payer_id = c.payer_id and (x.coverage_id is null or x.coverage_id = c.id) and ${finishedSql('x')} and x.status in ('active', 'inactive', 'not_found')
        order by ${newestSql('x')} limit 1) k on true
      where c.agency_id = $1 and c.deleted_at is null and (c.last_verified_on is null or c.last_verified_on < k.day) limit 500`, [ctx.agency.id]);
  for (const b of behind) await updateRecord(ctx, 'coverage', b.id, { last_verified_on: b.day, last_verified_result: `${statusLabels[b.status] ?? b.status}${String(b.method ?? '').startsWith('manual') ? ' (manual)' : ''}`, last_check_id: b.check_id }, { system: true, reason: `Check ${b.number} is newer than the verification on file` });
  return behind.length;
}
