// The figures of one billing month: what was delivered, billed, paid, adjusted and still open on its last day, by payer, contract, program and funding source.
// A charge counts as billed from the day its claim first went out, and a charge billed to the member from its date of service. What a closed month counted is kept per
// charge (`billing_month_charge`), so a charge sent, corrected or voided later moves the month it happens in and never a closed one: opening balance, plus billed, less
// money, is always the closing balance. Precedent: the roll-forward of receivables that accountants close a month with.
import { query } from '../../db/client.js';
import { closedTags, openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { addDays } from '../../lib/agency-date.js';
import { usDay } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { programWordSql } from '../../platform/program-name.js';
import { agencyPicklists } from '../../platform/engine.js';
import { getSettings } from '../reports/store.js';
import { agingRanges } from './figure-rules.js';
import { round2 } from './store.js';

registerDdl(`create table if not exists billing_month_charge (agency_id uuid not null references agency(id) on delete cascade, period text not null, service_line_id uuid not null, amount numeric not null, primary key (agency_id, period, service_line_id))`);
/** Stands before every month: what was billed before the first month that was closed. */
const OPENING = '0000-00';
export const nextMonth = (period: string) => { const [y, m] = period.split('-').map(Number); return m === 12 ? `${y! + 1}-01` : `${y}-${String(m! + 1).padStart(2, '0')}`; };
export const lastDay = (period: string) => addDays(`${nextMonth(period)}-01`, -1);

export interface MonthRow { payer: string; contract: string; program: string; source: string; delivered: number; delivered_amount: number; opening: number; billed: number; billed_prior: number; paid: number; contractual: number; other: number; written_off: number; outstanding: number }
export interface AgingRow { payer: string; amounts: number[]; total: number }
export interface SourceRow { source: string; services: number; amount: number; billed: number; paid: number }
export interface LooseRow { type: string; label: string; payer: string; amount: number }
export interface UnbilledRow { id: string | null; number: string | null; date: string; code: string | null; payer: string; program: string; amount: number; why: string }
export interface FlagRow { id: string | null; number: string; raised_on: string; grant: string; service: string | null; amount: number | null; settled: boolean; outcome: string; note: string | null; by: string | null }
export interface MonthFigures {
  period: string; from: string; to: string; totals: MonthRow[]; aging: { steps: string[]; rows: AgingRow[] }; sources: SourceRow[]; loose: LooseRow[];
  unbilled: { count: number; amount: number; rows: UnbilledRow[] }; flags: FlagRow[];
}
const LISTED = 2000; const MONEY = `'payment', 'recoupment', 'patient_payment', 'refund'`; const REDUCES = `${MONEY}, 'adjustment', 'other_adjustment', 'write_off'`;

/** Each charge as it stood on the first and the last day. $1 agency, $2 first day, $3 first day of the next month, $4 the month, $5 whether the months before are closed and kept. */
const BOOK = `with recursive up(id, at, above) as (
    select c.id, case when c.status not in ('draft', 'approved', 'rejected') then c.submitted_at end, c.original_claim_id from o_claim c where c.agency_id = $1 and c.deleted_at is null
    union all select up.id, case when o.status not in ('draft', 'approved', 'rejected') then o.submitted_at end, o.original_claim_id from up join o_claim o on o.id = up.above and o.agency_id = $1),
  sent as (select id, min(at) as at from up group by id),
  post as (select t.service_line_id as id, min(t.posted_on) as first_on, sum(t.amount) filter (where t.posted_on < $2::date) as before,
      sum(t.amount) filter (where t.type in (${MONEY}) and t.posted_on >= $2::date and t.posted_on < $3::date) as paid, sum(t.amount) filter (where t.type = 'adjustment' and t.posted_on >= $2::date and t.posted_on < $3::date) as contractual,
      sum(t.amount) filter (where t.type = 'other_adjustment' and t.posted_on >= $2::date and t.posted_on < $3::date) as other, sum(t.amount) filter (where t.type = 'write_off' and t.posted_on >= $2::date and t.posted_on < $3::date) as written_off
      from o_billing_transaction t where t.agency_id = $1 and t.deleted_at is null and t.status = 'posted' and t.service_line_id is not null and t.type in (${REDUCES}) group by 1),
  kept as (select service_line_id as id, sum(amount) as amount from billing_month_charge where agency_id = $1 and period < $4 group by 1),
  charge as (select l.*, agency_day(l.agency_id, l.voided_at) as ended_on, coalesce(agency_day(l.agency_id, s.at), case when l.claim_id is null and l.self_pay and l.status in ('member_bill', 'paid', 'written_off') then l.service_date when l.claim_id is null and l.status = 'written_off' then p.first_on end) as billed_on,
      coalesce(k.amount, 0) as kept, coalesce(p.before, 0) as before, coalesce(p.paid, 0) as paid_in, coalesce(p.contractual, 0) as contractual_in, coalesce(p.other, 0) as other_in, coalesce(p.written_off, 0) as written_in
      from o_service_line l left join sent s on s.id = l.claim_id left join post p on p.id = l.id left join kept k on k.id = l.id where l.agency_id = $1 and l.deleted_at is null),
  valued as (select c.*, case when $5::boolean then c.kept when c.billed_on < $2::date and (c.ended_on is null or c.ended_on >= $2::date) then coalesce(c.charge, 0) else 0 end as opened,
      case when c.billed_on < $3::date and (c.ended_on is null or c.ended_on >= $3::date) then coalesce(c.charge, 0) else 0 end as closing from charge c),
  book as (select v.*, v.closing - v.opened as moved, v.opened - v.before as opening_balance, v.closing - v.before - v.paid_in - v.contractual_in - v.other_in - v.written_in as open_balance,
      v.service_date >= $2::date and v.service_date < $3::date and (v.ended_on is null or v.ended_on >= $3::date) as delivered_now,
      case when v.self_pay then 'Member' else coalesce(p.name, 'No payer') end as payer_name, coalesce(k.name, 'No contract') as contract_name, coalesce(g.name, 'No program') as program_name, g.record_tag is not null as program_tagged, coalesce(${programWordSql('g', 'Restricted')}, 'No program') as program_word, case when v.self_pay then 'Member' else coalesce(f.name, p.name, 'Not recorded') end as plan_source
      from valued v left join o_payer p on p.id = v.payer_id left join o_payer_contract k on k.id = v.contract_id left join o_program g on g.id = v.program_id
      left join lateral (select x.name from o_funding_source x where x.agency_id = $1 and x.payer_id = v.payer_id and x.type = 'medi_cal_plan' and x.deleted_at is null order by x.created_at limit 1) f on true)`;
/** Something happened to the charge in the month. A total of a restricted program that stands for one member would name what that member gets, so it reads "Restricted". */
const HERE = '(delivered_now or moved <> 0 or paid_in <> 0 or contractual_in <> 0 or other_in <> 0 or written_in <> 0)';
type Shares = Array<{ name: string; percent: number }> | null;

/** Whether months before this one are closed and what they counted is kept. */
export async function keptBefore(ctx: Ctx, period: string): Promise<boolean> {
  return (await query(`select 1 from o_billing_period b where b.agency_id = $1 and b.deleted_at is null and b.status = 'closed' and b.period = to_char($2::date - 1, 'YYYY-MM') and exists (select 1 from billing_month_charge m where m.agency_id = $1 and m.period <= b.period)`, [ctx.agency.id, `${period}-01`])).length > 0;
}
const args = async (ctx: Ctx, period: string) => [ctx.agency.id, `${period}-01`, `${nextMonth(period)}-01`, period, await keptBefore(ctx, period)];

/** Counted with tagged cases, whoever asks: amounts and counts only. A service of a tagged case stands in the lists without number, code or note. */
export async function monthFigures(ctx: Ctx, period: string): Promise<MonthFigures> {
  const p = await args(ctx, period); const [, from, next] = p as [string, string, string]; const to = lastDay(period);
  const steps = agingRanges((await getSettings(ctx.agency.id)).agingDays);
  const lists = await agencyPicklists(ctx.agency.id); const word = (list: string, v: unknown) => lists.find((l) => l.key === list)?.options.find((o) => o.value === v)?.label ?? String(v ?? '');
  const found = await openTags('billing', async () => ({
    totals: await query<MonthRow & { funding: Shares }>(`${BOOK} select payer_name as payer, contract_name as contract, case when program_tagged and (count(distinct member_id) filter (where ${HERE}) = 1 or count(distinct member_id) filter (where ${HERE} or opening_balance <> 0 or open_balance <> 0) = 1) then 'Restricted' else program_name end as program, plan_source as source, funding, count(*) filter (where delivered_now)::int as delivered, coalesce(sum(charge) filter (where delivered_now), 0)::float as delivered_amount,
        sum(opening_balance)::float as opening, sum(moved)::float as billed, coalesce(sum(moved) filter (where service_date < $2::date), 0)::float as billed_prior, sum(paid_in)::float as paid, sum(contractual_in)::float as contractual, sum(other_in)::float as other, sum(written_in)::float as written_off, sum(open_balance)::float as outstanding
        from book group by payer_name, contract_name, program_name, program_tagged, plan_source, funding`, p),
    aging: await query<{ payer: string; step: number; amount: number }>(`${BOOK} select payer_name as payer, (select count(*) from unnest($6::int[]) d where $3::date - 1 - service_date >= d)::int as step, sum(open_balance)::float as amount from book where abs(open_balance) > 0.004 group by 1, 2`, [...p, steps.slice(1).map((s) => s.from)]),
    unbilled: await query<{ id: string; number: string; date: string; code: string | null; payer: string; program: string; amount: number; status: string; hold_reason: string | null; claim: string | null; sent_on: string | null; n: number; total: number }>(`${BOOK} select b.id, b.number, b.service_date::text as date, coalesce(b.service_code, b.charge_label) as code, b.payer_name as payer, b.program_word as program, coalesce(b.charge, 0)::float as amount, b.status, b.hold_reason, c.status as claim, agency_day(b.agency_id, c.submitted_at)::text as sent_on, (count(*) over ())::int as n, (sum(b.charge) over ())::float as total
        from book b left join o_claim c on c.id = b.claim_id where b.service_date < $3::date and (b.ended_on is null or b.ended_on >= $3::date) and (b.billed_on is null or b.billed_on >= $3::date) and b.status <> 'non_billable' order by b.service_date, b.number limit ${LISTED}`, p),
    loose: await query<LooseRow>(`select t.type, coalesce(y.name, 'Member') as payer, sum(t.amount)::float as amount from o_billing_transaction t left join o_payer y on y.id = t.payer_id where t.agency_id = $1 and t.deleted_at is null and t.status = 'posted' and t.service_line_id is null and (t.type in ('payer_credit', 'payer_refund', 'interest', 'provider_adjustment', 'recoupment', 'member_credit') or t.type in ('patient_payment', 'refund') and t.opening_id is not null) and t.opening is not true
        and t.posted_on >= $2::date and t.posted_on < $3::date group by 1, 2 having abs(sum(t.amount)) > 0.004 order by 2, 1`, [ctx.agency.id, from, next]),
    flags: await query<{ id: string; number: string; raised_on: string; grant: string; line: string | null; service: string | null; amount: number | null; status: string; resolution: string | null; note: string | null; by: string | null }>(`select f.id, f.number, agency_day(f.agency_id, f.raised_at)::text as raised_on, g.name as grant, f.service_line_id as line, l.number as service, l.charge::float as amount, f.status, f.resolution, f.resolution_note as note, u.name as by
        from o_funding_flag f join o_grant g on g.id = f.grant_id left join o_service_line l on l.id = f.service_line_id left join "user" u on u.id = f.resolved_by where f.agency_id = $1 and f.deleted_at is null and f.status <> 'cleared' and agency_day(f.agency_id, f.raised_at) < $3::date
        and (f.resolved_at is null or agency_day(f.agency_id, f.resolved_at) >= $2::date) order by f.raised_at limit 500`, [ctx.agency.id, from, next]),
  }));
  // What a wider circle reads names no service of a tagged case.
  const ids = [...found.unbilled.map((u) => u.id), ...found.flags.map((f) => f.line).filter((x): x is string => Boolean(x))];
  const plain = new Set((await closedTags(() => query<{ id: string }>(`select s.id from o_service_line s where s.agency_id = $1 and s.id = any($2::uuid[]) and not exists (select 1 from billing_origin o where o.line_id = s.id) and (s.episode_id is null or exists (select 1 from o_episode e where e.id = s.episode_id)) and (s.note_id is null or exists (select 1 from o_note n where n.id = s.note_id))`, [ctx.agency.id, ids]))).map((r) => r.id));

  const totals = new Map<string, MonthRow>(); const sources = new Map<string, SourceRow>(); const NUMBERS = ['delivered', 'delivered_amount', 'opening', 'billed', 'billed_prior', 'paid', 'contractual', 'other', 'written_off', 'outstanding'] as const;
  for (const { funding, ...r } of found.totals) {
    const shares = funding?.length ? funding : [{ name: r.source, percent: 100 }]; const source = shares.length === 1 ? shares[0]!.name : shares.map((s) => `${s.name} ${s.percent}%`).join(', ');
    const key = [r.payer, r.contract, r.program, source].join('|'); const row = totals.get(key) ?? { ...r, source, ...Object.fromEntries(NUMBERS.map((k) => [k, 0])) } as MonthRow; for (const k of NUMBERS) row[k] = round2(row[k] + r[k]); totals.set(key, row);
    for (const s of shares) { const one = sources.get(s.name) ?? { source: s.name, services: 0, amount: 0, billed: 0, paid: 0 }; const part = s.percent / 100; one.services += r.delivered; one.amount = round2(one.amount + r.delivered_amount * part); one.billed = round2(one.billed + r.billed * part); one.paid = round2(one.paid + r.paid * part); sources.set(s.name, one); }
  }
  const aging = new Map<string, number[]>(); for (const a of found.aging) { const row = aging.get(a.payer) ?? steps.map(() => 0); row[a.step] = round2(row[a.step]! + a.amount); aging.set(a.payer, row); }
  const why = (u: (typeof found.unbilled)[number]) => (u.status === 'held' ? `On hold: ${word('hold_reason', u.hold_reason) || 'no reason recorded'}` : u.claim ? (u.claim === 'approved' ? 'Claim approved, not sent' : u.claim === 'rejected' ? 'Claim rejected' : u.claim === 'draft' ? 'On a draft claim' : u.sent_on ? `Billed later, on ${usDay(u.sent_on)}` : 'On a claim') : u.status === 'encounter_only' ? 'Reported only, not on a claim' : 'Ready, not on a claim');
  return {
    period, from, to, totals: [...totals.values()].filter((r) => NUMBERS.some((k) => r[k] !== 0)).sort((a, b) => [a.payer, a.contract, a.program, a.source].join('|').localeCompare([b.payer, b.contract, b.program, b.source].join('|'))),
    aging: { steps: steps.map((s) => s.label), rows: [...aging].map(([payer, amounts]) => ({ payer, amounts, total: round2(amounts.reduce((s, a) => s + a, 0)) })).sort((a, b) => a.payer.localeCompare(b.payer)) },
    sources: [...sources.values()].filter((s) => s.services || s.billed || s.paid).sort((a, b) => a.source.localeCompare(b.source)), loose: found.loose.map((l) => ({ ...l, label: word('billing_tx_type', l.type), amount: round2(l.amount) })),
    unbilled: { count: found.unbilled[0]?.n ?? 0, amount: round2(found.unbilled[0]?.total ?? 0), rows: found.unbilled.map((u) => { const open = plain.has(u.id); return { id: open ? u.id : null, number: open ? u.number : null, date: u.date, code: open ? u.code : null, payer: u.payer, program: open ? u.program : 'Restricted', amount: u.amount, why: why(u) }; }) },
    flags: found.flags.map((f) => { const open = !f.line || plain.has(f.line); const settled = f.status === 'resolved'; return { id: open ? f.id : null, number: f.number, raised_on: f.raised_on, grant: f.grant, service: open ? f.service : null, amount: f.amount, settled, outcome: settled ? word('funding_flag_resolution', f.resolution) : 'Not settled', note: open ? f.note : null, by: settled ? f.by : null }; }),
  };
}

/** Keeps what the month counted, per charge, when it is closed. The first month closed also keeps what was billed before it. */
export async function keepMonth(ctx: Ctx, period: string): Promise<void> {
  const p = await args(ctx, period);
  await openTags('billing', async () => {
    if (!p[4]) { await query(`delete from billing_month_charge where agency_id = $1`, [ctx.agency.id]); await query(`insert into billing_month_charge (agency_id, period, service_line_id, amount) ${BOOK} select $1, '${OPENING}', id, opened from book where opened <> 0`, p); }
    await query(`delete from billing_month_charge where agency_id = $1 and period = $2`, [ctx.agency.id, period]);
    await query(`insert into billing_month_charge (agency_id, period, service_line_id, amount) ${BOOK} select $1, $4, id, moved from book where moved <> 0`, p);
  });
}
/** A month that is opened again counts afresh; the months before it stay as they are. */
export async function dropMonth(ctx: Ctx, period: string): Promise<void> { await query(`delete from billing_month_charge where agency_id = $1 and period = $2`, [ctx.agency.id, period]); }
