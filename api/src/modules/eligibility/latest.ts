// The latest eligibility check, defined once. Every place that says "the latest check" reads it here, so that a member's page, a hold, a gate and a form
// never give different answers. A check counts when it was run (it has its time), is no test, was not corrected by a later one and is not still waiting.
// A row without a time was never asked of a payer; Postgres would sort it first in "newest first".
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { defineCopy } from '../../platform/facts.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { statusLabels } from './changes.js';

/** The condition of a check that counts, for the alias of o_eligibility_check. */
export const finishedSql = (c: string): string => `${c}.deleted_at is null and ${c}.test_check is not true and ${c}.replaced_by_id is null and ${c}.run_at is not null and coalesce(${c}.status, case when ${c}.active is null then 'pending' else 'answered' end) not in ('pending', 'queued')`;
/** Newest first. */
export const newestSql = (c: string): string => `${c}.run_at desc, ${c}.created_at desc`;


/** The answer that verifies a coverage: the newest definite one of this member and payer. A check about another coverage of the same payer does not count, except the one a person chose. */
const provingSql = (c: string, what: string): string => `(select ${what} from o_eligibility_check x where x.agency_id = ${c}.agency_id and x.member_id = ${c}.member_id and x.payer_id = ${c}.payer_id and (x.coverage_id is null or x.coverage_id = ${c}.id or x.id = ${c}.last_check_id)
  and ${finishedSql('x')} and x.status in ('active', 'inactive', 'not_found') order by ${newestSql('x')} limit 1)`;
const dayOfSql = (x: string): string => `agency_day(${x}.agency_id, ${x}.run_at)`;
const resultSql = `case x.status ${['active', 'inactive', 'not_found'].map((k) => `when '${k}' then '${statusLabels[k]!.replaceAll("'", "''")}'`).join(' ')} end || case when coalesce(x.method, '') like 'manual%' then ' (manual)' else '' end`;

export const VERIFIED = 'coverage_verified';
/** "Last verified" on a coverage is a copy of that answer, so the date beside a coverage always is that of the check listed under it. A date from a prior system stands until a check here is newer. */
defineCopy({
  key: VERIFIED, reason: 'Newest eligibility check on file', object: 'coverage',
  when: (c) => `${provingSql(c, '1')} is not null and (${c}.last_check_id is not null or ${c}.last_verified_on is null or ${c}.last_verified_on <= ${provingSql(c, dayOfSql('x'))})`,
  sets: { last_verified_on: (c) => provingSql(c, dayOfSql('x')), last_verified_result: (c) => provingSql(c, resultSql), last_check_id: (c) => provingSql(c, 'x.id') },
  follows: {
    coverage: (c) => (c.type === 'created' || c.type === 'restored' || c.changes.payer_id || c.changes.member_id || c.changes.last_check_id ? [c.record.id] : []),
    eligibility_check: async (c) => (c.record.member_id ? (await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null`, [c.ctx.agency.id, c.record.member_id, c.record.payer_id ?? null])).map((r) => r.id) : []),
  },
});

/** Rows that a script left without a time, a way or an answer say nothing. At an agency with fictional records only they are taken out of the lists. */
export async function dropEmptyChecks(ctx: Ctx): Promise<void> {
  if (isFictionalOnly(ctx.agency)) await query(`update o_eligibility_check set deleted_at = updated_at where agency_id = $1 and deleted_at is null and run_at is null and status is null and method is null and created_at < $2::timestamptz - interval '1 day'`, [ctx.agency.id, now()]);
}
