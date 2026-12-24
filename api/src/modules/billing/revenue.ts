// The revenue view of the billing home: where the charges of a period stand, and the measures of the revenue cycle with their definitions.
// Precedent: the revenue cycle dashboards of the leading claim products, where each number opens the list it counts.
// Counted from the agency's own records, for a period, a payer or a category of payers, and a program. Amounts need the right to see rates. A person who
// may not open charges gets totals only, without the numbers that rest on a few people (reports/suppress.ts).
import { payerDaysSql } from './payer-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { count } from '../../lib/words.js';
import { getSettings } from '../reports/store.js';
import { isSmall, NOT_SHOWN_NOTE, protect } from '../reports/suppress.js';
import { defineAction, fieldError } from './access.js';
import { daysInAr, denialRate, firstPass, scoped, type Scope } from './figures.js';
import { WITH_PAYER } from './open-balance.js';
import { OUTSTANDING, POSITION, POSITIONS } from './positions.js';
import { billingSettings, round2, today } from './store.js';

type Num = number | null;
export interface PositionRow { key: string; label: string; about: string; charges: Num; billed: Num; paid: Num; open: Num }
export interface Measure { key: string; label: string; definition: string; value: Num; unit: 'days' | 'percent' | 'money' | 'charges'; basis: string | null; /** False: too few people behind it to show. */ shown: boolean; report: string | null }

const one = async <T>(ctx: Ctx, sql: string, params: unknown[]) => (await query<T>(sql, [ctx.agency.id, ...params]))[0]!;
const FROM = `from o_service_line l left join o_claim c on c.id = l.claim_id and c.deleted_at is null where l.agency_id = $1 and l.deleted_at is null`;
const share = (part: number, whole: number): Num => (whole > 0 ? round2((part / whole) * 100) : null);

/** The charges with a date of service in the period, by where they stand today. */
async function positions(ctx: Ctx, from: string, to: string, scope: Scope, hideBelow: number | null, money: boolean) {
  const params: unknown[] = [from, to]; const only = scoped(ctx, scope, params).line();
  const sums = `count(*)::int as charges, count(distinct l.member_id)::int as people, coalesce(sum(l.charge), 0)::float as billed, coalesce(sum(l.paid), 0)::float as paid, coalesce(sum(l.balance) filter (where ${WITH_PAYER}), 0)::float as open`;
  type Sum = { key: string; charges: number; people: number; billed: number; paid: number; open: number };
  const found = await query<Sum>(`select ${POSITION} as key, ${sums} ${FROM} and l.service_date between $2 and $3${only} group by 1`, [ctx.agency.id, ...params]);
  const rest = await query<Sum & { unpriced: number }>(`select x.key, ${sums}, count(*) filter (where l.charge is null)::int as unpriced from (values ('recorded'), ('outstanding')) x(key), o_service_line l left join o_claim c on c.id = l.claim_id and c.deleted_at is null
    where l.agency_id = $1 and l.deleted_at is null and l.service_date between $2 and $3${only} and (x.key = 'recorded' or ${WITH_PAYER}) group by 1`, [ctx.agency.id, ...params]);
  const by = new Map([...found, ...rest].map((r) => [r.key, r]));
  const hidden = hideBelow === null ? new Map<string, unknown>() : protect(new Map([...by].map(([k, r]) => [k, r.people])), [{ parent: 'recorded', children: found.map((r) => r.key) }], hideBelow);
  const row = (p: { key: string; label: string; about: string }): PositionRow => {
    const r = by.get(p.key); const gone = hidden.has(p.key); const amount = (v: number | undefined): Num => (gone || !money ? null : round2(v ?? 0));
    return { ...p, charges: gone ? null : r?.charges ?? 0, billed: amount(r?.billed), paid: amount(r?.paid), open: amount(r?.open) };
  };
  const unpriced = rest.find((r) => r.key === 'recorded')?.unpriced ?? 0;
  return {
    recorded: row({ key: 'recorded', label: 'Services recorded', about: 'Every charge with a date of service in the period.' }), rows: POSITIONS.map(row), outstanding: row(OUTSTANDING),
    // A charge with no amount adds nothing to the sums, so the page says how many there are. Among few people it is one more number not to show.
    unpriced: hideBelow === null ? unpriced : null, leftOut: hidden.size > 0,
  };
}

async function measures(ctx: Ctx, from: string, to: string, scope: Scope, hideBelow: number | null, money: boolean): Promise<Measure[]> {
  const s = billingSettings(ctx); const day = today(ctx);
  const params = () => [from, to] as unknown[];
  const ask = async <T>(sql: (only: string) => string, of: 'line' | 'claim' | 'answer', start: unknown[]) => { const only = scoped(ctx, scope, start)[of](); return one<T>(ctx, sql(only), start); };
  type Lag = { value: Num; n: number; people: number };
  const lag = (days: string) => `select percentile_cont(0.5) within group (order by ${days})::float as value, count(*)::int as n`;
  const [toBill, chargeLag, postingLag, net, old, holds, exposure, ar, denied, first] = await Promise.all([
    ask<Lag>((only) => `${lag(`agency_day($1, coalesce(o.submitted_at, c.submitted_at)) - l.service_date`)}, count(distinct l.member_id)::int as people from o_service_line l join o_claim c on c.id = l.claim_id left join o_claim o on o.id = c.original_claim_id
      where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and c.deleted_at is null and agency_day($1, coalesce(o.submitted_at, c.submitted_at)) between $2 and $3${only}`, 'line', params()),
    ask<Lag>((only) => `${lag(`agency_day($1, l.created_at) - l.service_date`)}, count(distinct l.member_id)::int as people from o_service_line l where l.agency_id = $1 and l.deleted_at is null and agency_day($1, l.created_at) between $2 and $3 and agency_day($1, l.created_at) >= l.service_date${only}`, 'line', params()),
    ask<Lag>((only) => `${lag(`agency_day($1, rl.posted_at) - coalesce(r.received_on, r.payment_date)`)}, count(distinct rl.member_id)::int as people from o_remittance_line rl join o_remittance r on r.id = rl.remittance_id
      where rl.agency_id = $1 and rl.deleted_at is null and rl.posted and not coalesce(rl.reversed, false) and agency_day($1, rl.posted_at) between $2 and $3 and agency_day($1, rl.posted_at) >= coalesce(r.received_on, r.payment_date)${only}`, 'answer', params()),
    ask<{ paid: number; due: number; people: number }>((only) => `select coalesce(sum(l.paid), 0)::float as paid, coalesce(sum(l.charge - coalesce(l.adjusted, 0)), 0)::float as due, count(distinct l.member_id)::int as people from o_service_line l
      where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and not coalesce(l.self_pay, false) and l.charge is not null and l.status in ('paid', 'denied', 'written_off') and l.service_date between $2 and $3${only}`, 'line', params()),
    ask<{ amount: number; n: number; people: number; total: number }>((only) => `select coalesce(sum(l.balance) filter (where x.late), 0)::float as amount, count(*) filter (where x.late)::int as n, count(distinct l.member_id) filter (where x.late)::int as people, coalesce(sum(l.balance), 0)::float as total
      from o_service_line l join o_claim c on c.id = l.claim_id cross join lateral (select $2::date - agency_day($1, c.submitted_at) > 90 as late) x where l.agency_id = $1 and l.deleted_at is null and ${WITH_PAYER}${only}`, 'line', [day]),
    ask<Lag & { oldest: Num }>((only) => `${lag(`$2::date - agency_day($1, l.held_at)`)}, max($2::date - agency_day($1, l.held_at))::int as oldest, count(distinct l.member_id)::int as people from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' and l.held_at is not null${only}`, 'line', [day]),
    ask<{ amount: number; n: number; people: number; past: number }>((only) => `select coalesce(sum(coalesce(l.expected, l.charge)), 0)::float as amount, count(*)::int as n, count(distinct l.member_id)::int as people, count(*) filter (where l.filing_deadline < $2::date)::int as past
      from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.status in ('ready', 'held', 'encounter_only') and l.claim_id is null and l.filing_deadline <= ($2::date + ${payerDaysSql('filing_alert', 'l.payer_id', '$2', '$3')})${only}`, 'line', [day, s.filingWarnDays]),
    daysInAr(ctx, scope), denialRate(ctx, from, to, scope), firstPass(ctx, from, to, scope),
  ]);
  const out: Measure[] = []; const add = (key: string, label: string, definition: string, unit: Measure['unit'], value: Num, basis: string | null, people: number[], report: string | null) => {
    const shown = hideBelow === null || !people.some((x) => isSmall(x, hideBelow)); out.push({ key, label, definition, unit, value: shown ? value : null, basis: shown ? basis : null, shown, report });
  };
  const days = (r: Lag, word: string, words?: string) => (r.n ? `Median of ${count(r.n, word, words)}` : null);
  add('charge_lag', 'Charge lag', 'Days from the date of service until the charge was recorded, for charges recorded in the period.', 'days', chargeLag.value, days(chargeLag, 'charge'), [chargeLag.people], null);
  add('days_to_bill', 'Days to bill', 'Days from the date of service until the claim was first sent, for claims sent in the period.', 'days', toBill.value, days(toBill, 'charge'), [toBill.people], 'claims_sent');
  add('hold_aging', 'Hold aging', 'Days on hold so far, for charges on hold today.', 'days', holds.value, holds.n ? `Median of ${count(holds.n, 'charge')}. The longest is ${count(Number(holds.oldest ?? 0), 'day')}` : null, [holds.people], 'unbilled_charges');
  add('filing_exposure', 'Near or past the filing deadline', `Charges on no claim yet whose last filing day has passed or comes within ${count(s.filingWarnDays, 'day')}.`, money ? 'money' : 'charges', money ? round2(exposure.amount) : exposure.n, exposure.n ? `${count(exposure.n, 'charge')}, ${exposure.past} past the deadline` : null, [exposure.people], null);
  add('rejection_rate', 'Rejection rate', 'Original claims turned back before processing, of those the payer took in or turned back, by the date sent.', 'percent', first.rejectionRate, first.answered ? `${first.rejected} of ${count(first.answered, 'claim')}` : null, first.intakePeople, 'claims_sent');
  add('first_pass', 'First-pass rate', 'Original claims decided without a rejection, a denial or a correction, of those that came to an answer, by the date sent.', 'percent', first.firstPassRate, first.decided ? `${first.right} of ${count(first.decided, 'claim')}` : null, first.people, 'first_pass_rate');
  add('denial_rate', 'Denial rate', 'Lines denied, of the lines payers decided in the period. Encounters that are only reported, with no payment due, are left out.', 'percent', denied.rate, denied.lines ? `${denied.denied} of ${count(denied.lines, 'line')}` : null, denied.people, 'denial_rate');
  add('days_to_payment', 'Days to payment', 'Days from sending the claim until the payment date, for payments of the last 180 days.', 'days', ar.daysToPayment.median, ar.daysToPayment.claims ? `Median of ${count(ar.daysToPayment.claims, 'claim')}. Nine of ten within ${count(Math.round(ar.daysToPayment.p90 ?? 0), 'day')}` : null, [ar.daysToPayment.people], 'days_to_payment');
  add('posting_lag', 'Posting lag', 'Days from receiving the remittance until its lines were posted, for lines posted in the period.', 'days', postingLag.value, days(postingLag, 'line'), [postingLag.people], null);
  if (money) add('net_collection', 'Net collection rate', 'Paid, of the billed amount after contract adjustments, for charges the payer decided, by date of service.', 'percent', share(net.paid, net.due), net.due > 0 ? 'Charges with a date of service in the period' : null, [net.people], 'ar_summary');
  add('days_in_ar', 'Days in receivables', 'Open balance divided by the average charges sent per day in the last 90 days.', 'days', ar.daysInAr, null, [], 'ar_aging');
  add('over_90', 'Open for more than 90 days', 'What payers still owe on claims sent more than 90 days ago.', money ? 'money' : 'charges', money ? round2(old.amount) : old.n, old.n ? `${count(old.n, 'charge')}${money ? `, ${share(old.amount, old.total) ?? 0}% of the open balance` : ''}` : null, [old.people], 'ar_aging');
  return out;
}

export async function revenue(ctx: Ctx, i: Scope & { from: string; to: string }) {
  if (i.to < i.from) throw fieldError('to', 'End date must be on or after the start date.');
  const team = ctx.can('service_line.view'); const money = ctx.can('rate.view'); const hideBelow = team ? null : (await getSettings(ctx.agency.id)).suppressThreshold;
  const [where, list] = await Promise.all([positions(ctx, i.from, i.to, i, hideBelow, money), measures(ctx, i.from, i.to, i, hideBelow, money)]);
  const leftOut = where.leftOut || list.some((m) => !m.shown);
  return { from: i.from, to: i.to, asOf: today(ctx), money, mayOpen: team, ...where, measures: list, note: leftOut ? NOT_SHOWN_NOTE : null };
}

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
defineAction({
  name: 'show_revenue', title: 'Show revenue', effect: 'read', permission: ['reports.view'],
  description: 'Where the charges of a period stand, from recorded to paid, with counts and amounts, and the revenue cycle measures: days to bill, rejection, first-pass and denial rates, lags, net collection rate, days in receivables. For one payer, payer category or program when given.',
  input: z.object({ from: DAY.describe('First date of service.'), to: DAY.describe('Last date of service.'), payer_id: z.uuid().optional().describe('Only this payer.'), payer_category: z.string().max(60).optional().describe('Only payers of this category (payer_category).'), program_id: z.uuid().optional().describe('Only this program.') }),
  run: revenue,
});
