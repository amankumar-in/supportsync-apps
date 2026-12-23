// What each billing figure counts, written down once. The billing pages read these functions, and the ready-made reports, the dashboards and the metric library use the same
// rules (`figure-rules.ts`), so one figure cannot have two answers. `test/reports/money-notes.db.test.ts` compares both sides.
//   Open balance        what payers still have to pay, counted on charges: a claim to a second payer or a corrected claim holds the same charge again.
//   Denial rate         lines a payer denied, of the lines it decided, by the date of the remittance.
//   First-pass rate     original claims decided without a rejection, a denial or a correction, of the original claims with an answer, by the date sent.
//   Clean claim rate    original claims the payer took in without a rejection, of the ones it took in or rejected, by the date sent.
//   Days to payment     from sending a claim to the date of the payment, only for claims on which money came.
//   Days in A/R         open balance divided by the average charges sent per day in the last 90 days.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { ANSWERED, DECIDED, FIRST_ANSWERED, FIRST_SENT, PAID_CLAIMS, TROUBLE, whereOf } from './figure-rules.js';
import { WITH_PAYER } from './open-balance.js';
import { mine } from './access.js';
import { ofCategory, round2, today, type Row } from './store.js';

const q = async <T = Row>(ctx: Ctx, sql: string, params: unknown[] = []) => (await query<T>(sql, [ctx.agency.id, ...params]))[0]!;

const percent = (part: number, whole: number): number | null => (whole ? round2((part / whole) * 100) : null);
const troubled = `exists (select 1 from o_work_item w where w.claim_id = c.id and w.deleted_at is null and ${whereOf(TROUBLE, 'w')})`;

/** A figure for one payer, one category of payers or one program. Left out: the whole agency. */
export interface Scope { payer_id?: string; payer_category?: string; program_id?: string }
/** The scope and the person's own caseload as conditions (`and …`) on a charge `l`, a claim `c` or an answered line `rl`. `params` are the values after the agency. */
export function scoped(ctx: Ctx, scope: Scope, params: unknown[]) {
  const p = (v: unknown) => `$${params.push(v) + 1}`; const all = (parts: string[]) => parts.filter((x) => x !== 'true').map((x) => ` and ${x}`).join('');
  const payer = (column: string) => [...(scope.payer_id ? [`${column} = ${p(scope.payer_id)}::uuid`] : []), ...(scope.payer_category ? [ofCategory(column, p(scope.payer_category))] : [])];
  return {
    line: () => all([...payer('l.payer_id'), ...(scope.program_id ? [`l.program_id = ${p(scope.program_id)}::uuid`] : []), mine(ctx, 'service_line', 'l.id', params, 1)]),
    claim: () => all([...payer('c.payer_id'), ...(scope.program_id ? [`exists (select 1 from o_service_line sl where sl.agency_id = $1 and sl.deleted_at is null and sl.claim_id = coalesce(c.primary_claim_id, c.id) and sl.program_id = ${p(scope.program_id)}::uuid)`] : []), mine(ctx, 'claim', 'c.id', params, 1)]),
    answer: () => all([...payer('r.payer_id'), ...(scope.program_id ? [`rl.service_line_id in (select sl.id from o_service_line sl where sl.agency_id = $1 and sl.program_id = ${p(scope.program_id)}::uuid)`] : []), mine(ctx, 'service_line', 'rl.service_line_id', params, 1)]),
  };
}

/** What payers still have to pay today. */
export async function openBalance(ctx: Ctx, scope: Scope = {}): Promise<number> {
  const params: unknown[] = []; const only = scoped(ctx, scope, params).line();
  return round2((await q<{ total: number }>(ctx, `select coalesce(sum(l.balance), 0)::float as total from o_service_line l join o_claim c on c.id = l.claim_id where l.agency_id = $1 and l.deleted_at is null and ${WITH_PAYER}${only}`, params)).total);
}

/** SQL for the money still open on some claims (`which` speaks of claim c), each charge once: the claim to the next payer has the charges of the first one. */
export const openOn = (which: string): string => `(select coalesce(sum(l.balance), 0) from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and l.claim_id in (
  select coalesce(c.primary_claim_id, c.id) from o_claim c where c.agency_id = $1 and c.deleted_at is null and ${which}))::float`;

/** The lines payers decided in a period, for the denial rate and everything listed beside it. `rl` is the line, `r` its remittance; $2 and $3 are the period. */
export const DECIDED_LINES = `from o_remittance_line rl join o_remittance r on r.id = rl.remittance_id where rl.agency_id = $1 and rl.deleted_at is null and ${whereOf(ANSWERED, 'rl')} and r.payment_date between $2 and $3`;
export async function denialRate(ctx: Ctx, from: string, to: string, scope: Scope = {}) {
  const params: unknown[] = [from, to]; const only = scoped(ctx, scope, params).answer();
  const r = await q<{ lines: number; denied: number; billed: number; denied_amount: number; people_in: number; people_out: number }>(ctx, `select count(*)::int as lines, count(*) filter (where rl.is_denial)::int as denied, coalesce(sum(rl.billed), 0)::float as billed, coalesce(sum(rl.billed) filter (where rl.is_denial), 0)::float as denied_amount,
    count(distinct rl.member_id) filter (where rl.is_denial)::int as people_in, count(distinct rl.member_id) filter (where not coalesce(rl.is_denial, false))::int as people_out ${DECIDED_LINES}${only}`, params);
  return { lines: r.lines, denied: r.denied, rate: percent(r.denied, r.lines), billed: round2(r.billed), deniedAmount: round2(r.denied_amount), rateByAmount: percent(r.denied_amount, r.billed), people: [r.people_in, r.people_out] };
}

/** How many original claims sent in a period were right the first time, and how many the payer took in without a rejection. */
export async function firstPass(ctx: Ctx, from: string, to: string, scope: Scope = {}) {
  const params: unknown[] = [from, to]; const only = scoped(ctx, scope, params).claim();
  const r = await q<{ sent: number; decided: number; right: number; answered: number; taken: number; right_people: number; wrong_people: number; taken_people: number; refused_people: number }>(ctx, `
    with sent as (select c.status, c.member_id, ${whereOf(FIRST_ANSWERED, 'c')} as has_answer, ${whereOf(DECIDED, 'c')} as decided, ${troubled} as trouble,
        c.status = 'rejected' or exists (select 1 from o_work_item w where w.claim_id = c.id and w.deleted_at is null and w.type = 'rejection')
          or exists (select 1 from o_claim_submission s where s.claim_id = c.id and s.deleted_at is null and s.status = 'rejected') as rejected
      from o_claim c where c.agency_id = $1 and c.deleted_at is null and ${whereOf(FIRST_SENT, 'c')} and agency_day($1, c.submitted_at) between $2 and $3${only})
    select count(*)::int as sent, count(*) filter (where has_answer)::int as decided, count(*) filter (where decided and not trouble)::int as right,
      count(*) filter (where rejected or status in ('accepted', 'adjudicated', 'closed', 'superseded'))::int as answered, count(*) filter (where not rejected and status in ('accepted', 'adjudicated', 'closed', 'superseded'))::int as taken,
      count(distinct member_id) filter (where decided and not trouble)::int as right_people, count(distinct member_id) filter (where has_answer and not (decided and not trouble))::int as wrong_people,
      count(distinct member_id) filter (where not rejected and status in ('accepted', 'adjudicated', 'closed', 'superseded'))::int as taken_people, count(distinct member_id) filter (where rejected)::int as refused_people from sent`, params);
  return { sent: r.sent, decided: r.decided, right: r.right, firstPassRate: percent(r.right, r.decided), answered: r.answered, takenIn: r.taken, cleanClaimRate: percent(r.taken, r.answered), rejected: r.answered - r.taken, rejectionRate: percent(r.answered - r.taken, r.answered), people: [r.right_people, r.wrong_people], intakePeople: [r.taken_people, r.refused_people] };
}

/** Days from sending to payment, for the payments of the last 180 days. A claim whose payment is dated before it was sent has a wrong date and is left out. */
export async function daysToPayment(ctx: Ctx, scope: Scope = {}) {
  const params: unknown[] = [today(ctx)]; const only = scoped(ctx, scope, params).claim();
  const day = `(c.paid_on - agency_day($1, c.submitted_at))`;
  const r = await q<{ median: number | null; p90: number | null; claims: number; people: number }>(ctx, `select percentile_cont(0.5) within group (order by ${day})::float as median, percentile_cont(0.9) within group (order by ${day})::float as p90, count(*)::int as claims, count(distinct c.member_id)::int as people
    from o_claim c where c.agency_id = $1 and c.deleted_at is null and ${whereOf(PAID_CLAIMS, 'c')} and ${day} >= 0 and c.paid_on > ($2::date - 180)${only}`, params);
  return { median: r.median === null ? null : round2(r.median), p90: r.p90 === null ? null : round2(r.p90), claims: r.claims, people: r.people };
}

/** Open balance divided by the average charges sent per day. A corrected charge counts once, as it stands now, on the day it was first sent. */
export async function daysInAr(ctx: Ctx, scope: Scope = {}) {
  const day = today(ctx); const params: unknown[] = [day]; const only = scoped(ctx, scope, params).line();
  const [outstanding, billed, paid] = await Promise.all([openBalance(ctx, scope), q<{ total: number }>(ctx, `
    select coalesce(sum(l.charge), 0)::float as total from o_service_line l join o_claim c on c.id = l.claim_id left join o_claim o on o.id = c.original_claim_id
     where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and not coalesce(l.self_pay, false) and c.deleted_at is null and c.status not in ('voided', 'superseded')
       and agency_day($1, coalesce(o.submitted_at, c.submitted_at)) between $2::date - 89 and $2::date${only}`, params), daysToPayment(ctx, scope)]);
  const daily = billed.total / 90;
  return { asOf: day, outstanding, chargesLast90Days: round2(billed.total), averageDailyCharges: round2(daily), daysInAr: daily > 0 ? round2(outstanding / daily) : null, daysToPayment: paid };
}
