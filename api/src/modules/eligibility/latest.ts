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
/** The newest try first. For a question about one date or month, among checks already narrowed to it, and for what happened last. */
export const newestSql = (c: string): string => `${c}.run_at desc, ${c}.created_at desc`;
/**
 * What is true now, first: the check with the newest date of service, however long ago or lately it was run. A check for November run today says nothing about December. A span counts up to today, and a check for a day
 * still to come speaks only where there is nothing else. Every place that shows or uses the current coverage orders by this.
 */
export const currentSql = (c: string): string => {
  const today = `agency_day(${c}.agency_id, '${now().toISOString()}'::timestamptz)`; const day = serviceDaySql(c);
  return `(${day} > ${today}), case when ${day} <= ${today} then least(coalesce(${c}.service_date_to, ${day}), ${today}) else ${day} end desc, ${newestSql(c)}`;
};
/** The date of service of a check; a row from before that was kept has the day it was run. */
export const serviceDaySql = (c: string): string => `coalesce(${c}.service_date, agency_day(${c}.agency_id, ${c}.run_at))`;

/**
 * Whether a check answers for this payer. One payer's answer says nothing about another one's: Medicare Part B not being active does not touch Medi-Cal. A Medi-Cal plan and Medi-Cal itself speak about the same
 * coverage. Without a payer every check counts.
 */
export const answersForSql = (c: string, payer: string): string => `(${payer} is null or ${c}.payer_id = ${payer} or exists (select 1 from o_payer pa join o_payer pb on pb.agency_id = pa.agency_id where pa.id = ${payer} and pb.id = ${c}.payer_id and ((pa.type = 'medi_cal_mcp' and pb.type = 'medi_cal_ffs') or (pa.type = 'medi_cal_ffs' and pb.type = 'medi_cal_mcp'))))`;
/** The payer that a member's care is about where no case or appointment names one: that of the open case, else the first coverage in force. */
export const mainPayerSql = (agency: string, member: string): string => `coalesce((select e.payer_id from o_episode e where e.agency_id = ${agency} and e.member_id = ${member} and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' and e.payer_id is not null order by (e.stage = 'enrolled') desc, e.created_at desc limit 1),
  (select v.payer_id from o_coverage v where v.agency_id = ${agency} and v.member_id = ${member} and v.deleted_at is null and coalesce(v.status, 'active') = 'active' order by v.rank nulls last, v.effective_date desc nulls last limit 1))`;

/** The answer that verifies a coverage: the definite one with the newest date of service of this member and payer. A check about another coverage of the same payer does not count, except the one a person chose. */
const provingSql = (c: string, what: string): string => `(select ${what} from o_eligibility_check x where x.agency_id = ${c}.agency_id and x.member_id = ${c}.member_id and x.payer_id = ${c}.payer_id and (x.coverage_id is null or x.coverage_id = ${c}.id or x.id = ${c}.last_check_id)
  and ${finishedSql('x')} and x.status in ('active', 'inactive', 'not_found') order by ${currentSql('x')} limit 1)`;
const dayOfSql = (x: string): string => `agency_day(${x}.agency_id, ${x}.run_at)`;
const resultSql = `case x.status ${['active', 'inactive', 'not_found'].map((k) => `when '${k}' then '${statusLabels[k]!.replaceAll("'", "''")}'`).join(' ')} end || case when coalesce(x.method, '') like 'manual%' then ' (manual)' else '' end`;

export const VERIFIED = 'coverage_verified';
/** "Last verified" on a coverage is a copy of that answer, so the date beside a coverage always is that of the check listed under it. A date from a prior system stands until a check here is newer, and is then kept beside it: charges of its month still rest on it. */
defineCopy({
  key: VERIFIED, reason: 'Newest eligibility check on file', object: 'coverage',
  when: (c) => `${provingSql(c, '1')} is not null and (${c}.last_check_id is not null or ${c}.last_verified_on is null or ${c}.last_verified_on <= ${provingSql(c, dayOfSql('x'))})`,
  sets: { last_verified_on: (c) => provingSql(c, dayOfSql('x')), last_verified_result: (c) => provingSql(c, resultSql), last_check_id: (c) => provingSql(c, 'x.id'),
    verified_before_on: (c) => `case when ${c}.last_check_id is null then coalesce(${c}.last_verified_on, ${c}.verified_before_on) else ${c}.verified_before_on end`, verified_before_result: (c) => `case when ${c}.last_check_id is null and ${c}.last_verified_on is not null then ${c}.last_verified_result else ${c}.verified_before_result end` },
  follows: {
    coverage: (c) => (c.type === 'created' || c.type === 'restored' || c.changes.payer_id || c.changes.member_id || c.changes.last_check_id ? [c.record.id] : []),
    eligibility_check: async (c) => (c.record.member_id ? (await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null`, [c.ctx.agency.id, c.record.member_id, c.record.payer_id ?? null])).map((r) => r.id) : []),
  },
});

/** Rows that a script left without a time, a way or an answer say nothing. At an agency with fictional records only they are taken out of the lists. */
export async function dropEmptyChecks(ctx: Ctx): Promise<void> {
  if (isFictionalOnly(ctx.agency)) await query(`update o_eligibility_check set deleted_at = updated_at where agency_id = $1 and deleted_at is null and run_at is null and status is null and method is null and created_at < $2::timestamptz - interval '1 day'`, [ctx.agency.id, now()]);
}
