// Billing reports. Every number is counted from the agency's own records at the moment it is asked for.
import { WITH_PAYER } from './open-balance.js';
import { mine } from './access.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { daysBetween } from './deadlines.js';
import { carcText } from './reference.js';
import { eligibilityNoAnswer } from './eligibility-batch.js';
import { billingSettings, create, n, round2, rows, today, twoPeopleRequired, update, type Row } from './store.js';

const q = <T = Row>(ctx: Ctx, sql: string, params: unknown[] = []) => query<T>(sql, [ctx.agency.id, ...params]);
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
export const defaultRange = (ctx: Ctx, from?: string, to?: string): [string, string] => {
  const end = to ?? today(ctx);
  if (from) return [from, end];
  const d = new Date(`${end}T00:00:00Z`);
  return [new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 5, 1)).toISOString().slice(0, 10), end];
};

/** Money still owed on claims that were sent, by how long it has been owed. */
export async function arAging(ctx: Ctx, options: { by?: 'payer' | 'program'; basis?: 'submission' | 'service'; asOf?: string } = {}) {
  const asOf = options.asOf ?? today(ctx);
  const by = options.by === 'program' ? 'program' : 'payer';
  const age = options.basis === 'service' ? `($2::date - l.service_date)` : `($2::date - (c.submitted_at at time zone $3)::date)`;
  const key = by === 'program' ? 'l.program_id' : 'c.payer_id';
  const list = await q(ctx, `
    select ${key} as id, (select ${by === 'program' ? 'name' : 'name'} from o_${by} x where x.id = ${key}) as name,
      coalesce(sum(l.balance) filter (where ${age} <= 30), 0)::float as "0_30",
      coalesce(sum(l.balance) filter (where ${age} between 31 and 60), 0)::float as "31_60",
      coalesce(sum(l.balance) filter (where ${age} between 61 and 90), 0)::float as "61_90",
      coalesce(sum(l.balance) filter (where ${age} between 91 and 120), 0)::float as "91_120",
      coalesce(sum(l.balance) filter (where ${age} > 120), 0)::float as "over_120",
      coalesce(sum(l.balance), 0)::float as total, count(distinct c.id)::int as claims, count(*)::int as charges
    from o_service_line l join o_claim c on c.id = l.claim_id
    where l.agency_id = $1 and l.deleted_at is null and ${WITH_PAYER}
    group by 1 order by total desc`, options.basis === 'service' ? [asOf] : [asOf, ctx.agency.timezone]);
  const buckets = ['0_30', '31_60', '61_90', '91_120', 'over_120'] as const;
  const totals: Row = { total: round2(list.reduce((s, r) => s + r.total, 0)) };
  for (const b of buckets) totals[b] = round2(list.reduce((s, r) => s + r[b], 0));
  return { asOf, by, basis: options.basis === 'service' ? 'service' : 'submission', buckets: [{ key: '0_30', label: '0 to 30 days' }, { key: '31_60', label: '31 to 60 days' }, { key: '61_90', label: '61 to 90 days' }, { key: '91_120', label: '91 to 120 days' }, { key: 'over_120', label: 'Over 120 days' }], rows: list.map((r) => ({ ...r, name: r.name ?? (by === 'program' ? 'No program' : 'No payer') })), totals };
}

/** How often the payer paid nothing for a line, and the reasons it gave most. Lines reported only for the record are left out. */
export async function denialReport(ctx: Ctx, options: { from?: string; to?: string } = {}) {
  const [from, to] = defaultRange(ctx, options.from, options.to);
  const base = `from o_remittance_line rl join o_remittance r on r.id = rl.remittance_id where rl.agency_id = $1 and rl.deleted_at is null and rl.posted and not coalesce(rl.is_reversal, false) and not coalesce(rl.reversed, false) and coalesce(rl.result, '') <> 'zero_pay_encounter' and r.payment_date between $2 and $3`;
  const [totals] = await q(ctx, `select count(*)::int as lines, count(*) filter (where rl.is_denial)::int as denied, coalesce(sum(rl.billed), 0)::float as billed, coalesce(sum(rl.billed) filter (where rl.is_denial), 0)::float as denied_amount ${base}`, [from, to]);
  const reasons = await q(ctx, `select a->>'group' as "group", a->>'reason' as reason, count(*)::int as lines, coalesce(sum((a->>'amount')::numeric), 0)::float as amount
    from o_remittance_line rl join o_remittance r on r.id = rl.remittance_id cross join lateral jsonb_array_elements(coalesce(rl.adjustments, '[]'::jsonb)) a
    where rl.agency_id = $1 and rl.deleted_at is null and rl.posted and rl.is_denial and not coalesce(rl.reversed, false) and r.payment_date between $2 and $3 group by 1, 2 order by lines desc, amount desc limit 15`, [from, to]);
  const byPayer = await q(ctx, `select r.payer_id as id, (select name from o_payer p where p.id = r.payer_id) as name, count(*)::int as lines, count(*) filter (where rl.is_denial)::int as denied ${base} group by 1 order by denied desc`, [from, to]);
  const causes = await q(ctx, `select coalesce(root_cause, 'not_set') as root_cause, count(*)::int as items, coalesce(sum(amount), 0)::float as amount, count(*) filter (where status in ('resolved', 'written_off'))::int as closed, coalesce(sum(recovered), 0)::float as recovered from o_work_item where agency_id = $1 and deleted_at is null and type = 'denial' and received_on between $2 and $3 group by 1 order by items desc`, [from, to]);
  const rejections = await q(ctx, `select count(*)::int as items from o_work_item where agency_id = $1 and deleted_at is null and type = 'rejection' and received_on between $2 and $3`, [from, to]);
  return {
    from, to, linesAdjudicated: totals!.lines, linesDenied: totals!.denied, denialRate: totals!.lines ? round2((totals!.denied / totals!.lines) * 100) : null,
    amountAdjudicated: round2(totals!.billed), amountDenied: round2(totals!.denied_amount), denialRateByAmount: totals!.billed ? round2((totals!.denied_amount / totals!.billed) * 100) : null,
    topReasons: reasons.map((r) => ({ code: `${r.group}-${r.reason}`, meaning: carcText(r.reason), lines: r.lines, amount: round2(r.amount) })),
    byPayer: byPayer.map((r) => ({ ...r, denialRate: r.lines ? round2((r.denied / r.lines) * 100) : null })), rootCauses: causes, rejections: rejections[0]!.items,
    note: 'Rejections (claims turned back before processing) are counted apart from denials.',
  };
}

/** Days in accounts receivable: what is owed now, divided by the average charges sent per day over the last 90 days. */
export async function daysInAr(ctx: Ctx, asOf?: string) {
  const day = asOf ?? today(ctx);
  const [owed] = await q(ctx, `select coalesce(sum(l.balance), 0)::float as total from o_service_line l join o_claim c on c.id = l.claim_id where l.agency_id = $1 and l.deleted_at is null and ${WITH_PAYER}`);
  const [billed] = await q(ctx, `select coalesce(sum(c.total_charge), 0)::float as total from o_claim c where c.agency_id = $1 and c.deleted_at is null and c.submitted_at is not null and coalesce(c.frequency, '1') = '1' and c.primary_claim_id is null and (c.submitted_at at time zone $3)::date > ($2::date - 90) and (c.submitted_at at time zone $3)::date <= $2::date`, [day, ctx.agency.timezone]);
  const [paid] = await q(ctx, `select percentile_cont(0.5) within group (order by (c.paid_on - (c.submitted_at at time zone $2)::date))::float as median, percentile_cont(0.9) within group (order by (c.paid_on - (c.submitted_at at time zone $2)::date))::float as p90, count(*)::int as claims from o_claim c where c.agency_id = $1 and c.deleted_at is null and c.paid_on is not null and c.submitted_at is not null and c.paid_on >= (c.submitted_at at time zone $2)::date and c.paid_on > ($3::date - 180)`, [ctx.agency.timezone, day]);
  const daily = billed!.total / 90;
  return { asOf: day, outstanding: round2(owed!.total), chargesLast90Days: round2(billed!.total), averageDailyCharges: round2(daily), daysInAr: daily > 0 ? round2(owed!.total / daily) : null, daysToPayment: { median: paid!.median === null ? null : round2(paid!.median), p90: paid!.p90 === null ? null : round2(paid!.p90), claims: paid!.claims } };
}

/** Share of original claims that were accepted and decided with no rejection, denial or correction. */
export async function cleanClaimRate(ctx: Ctx, options: { from?: string; to?: string } = {}) {
  const [from, to] = defaultRange(ctx, options.from, options.to);
  const [r] = await q(ctx, `
    with sent as (
      select c.id, c.status,
        exists (select 1 from o_claim_submission s where s.claim_id = c.id and s.deleted_at is null and s.status = 'rejected') as rejected,
        exists (select 1 from o_work_item w where w.claim_id = c.id and w.deleted_at is null and w.type in ('rejection', 'denial')) as problem,
        exists (select 1 from o_claim x where x.original_claim_id = c.id and x.deleted_at is null) as corrected
      from o_claim c where c.agency_id = $1 and c.deleted_at is null and c.submitted_at is not null and coalesce(c.frequency, '1') = '1' and c.primary_claim_id is null and (c.submitted_at at time zone $4)::date between $2 and $3)
    select count(*)::int as submitted, count(*) filter (where not rejected)::int as passed_front_end, count(*) filter (where status in ('adjudicated', 'closed'))::int as decided,
           count(*) filter (where status in ('adjudicated', 'closed') and not rejected and not problem and not corrected)::int as clean from sent`, [from, to, ctx.agency.timezone]);
  return { from, to, submitted: r!.submitted, decided: r!.decided, clean: r!.clean, cleanClaimRate: r!.decided ? round2((r!.clean / r!.decided) * 100) : null, firstPassAcceptanceRate: r!.submitted ? round2((r!.passed_front_end / r!.submitted) * 100) : null, note: 'Clean claim rate counts claims the payer has decided. Claims still waiting are not in it.' };
}

/** Charges by month of service; payments, adjustments and write-offs by month posted. */
export async function activityByPeriod(ctx: Ctx, options: { from?: string; to?: string; by?: 'payer' | 'program' | null } = {}) {
  const [from, to] = defaultRange(ctx, options.from, options.to);
  const charges = await q(ctx, `select to_char(service_date, 'YYYY-MM') as period, coalesce(sum(charge), 0)::float as charges, coalesce(sum(expected), 0)::float as expected, count(*)::int as services from o_service_line where agency_id = $1 and deleted_at is null and status <> 'non_billable' and service_date between $2 and $3 group by 1`, [monthStart(from), to]);
  const ledger = await q(ctx, `select to_char(posted_on, 'YYYY-MM') as period, type, coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and status = 'posted' and posted_on between $2 and $3 group by 1, 2`, [monthStart(from), to]);
  const periods = [...new Set([...charges.map((c) => c.period), ...ledger.map((l) => l.period)])].sort();
  const sum = (period: string, ...types: string[]) => round2(ledger.filter((l) => l.period === period && types.includes(l.type)).reduce((s, l) => s + l.total, 0));
  const out = periods.map((period) => {
    const c = charges.find((x) => x.period === period);
    return { period, services: c?.services ?? 0, charges: round2(c?.charges ?? 0), expected: round2(c?.expected ?? 0), payments: sum(period, 'payment', 'recoupment'), memberPayments: sum(period, 'patient_payment', 'refund'), adjustments: sum(period, 'adjustment', 'other_adjustment'), writeOffs: sum(period, 'write_off'), interest: sum(period, 'interest'), providerAdjustments: sum(period, 'provider_adjustment') };
  });
  const total = (key: keyof (typeof out)[number]) => round2(out.reduce((s, r) => s + Number(r[key]), 0));
  return { from: monthStart(from), to, rows: out, totals: { services: total('services'), charges: total('charges'), expected: total('expected'), payments: total('payments'), memberPayments: total('memberPayments'), adjustments: total('adjustments'), writeOffs: total('writeOffs'), interest: total('interest'), providerAdjustments: total('providerAdjustments') } };
}

/** Services delivered but not yet sent: where each one is stuck and how close its filing deadline is. */
export async function unbilled(ctx: Ctx) {
  const day = today(ctx);
  const warn = billingSettings(ctx).filingWarnDays;
  const forLines: unknown[] = []; const openLines = mine(ctx, 'service_line', 'l.id', forLines, 1); const forNotes: unknown[] = []; const openNotes = mine(ctx, 'note', 'n.id', forNotes, 1);
  const lines = await q(ctx, `
    select l.id, l.number, l.member_id, (select last_name || ', ' || first_name from o_member m where m.id = l.member_id) as member, l.service_date, l.service_code, l.units, l.charge, l.expected, l.status, l.hold_reason, l.hold_detail, l.filing_deadline, l.payer_id,
           (select name from o_payer p where p.id = l.payer_id) as payer, l.check_results->'filing' as filing, c.number as claim_number, c.status as claim_status
      from o_service_line l left join o_claim c on c.id = l.claim_id and c.deleted_at is null
     where l.agency_id = $1 and l.deleted_at is null and ((l.claim_id is null and l.status in ('ready', 'held', 'encounter_only')) or (c.status in ('draft', 'approved') and coalesce(c.frequency, '1') <> '8')) and ${openLines}
     order by l.filing_deadline asc nulls last, l.service_date asc limit 5000`, forLines);
  const list: Row[] = lines.map((l) => {
    const daysLeft = l.filing_deadline ? daysBetween(day, l.filing_deadline) : null;
    const reduce = n(l.filing?.reduce_percent);
    return { ...l, stage: l.claim_number ? (l.claim_status === 'approved' ? 'approved_not_sent' : 'on_draft_claim') : l.status, daysToDeadline: daysLeft, daysSinceService: daysBetween(String(l.service_date), day), atRisk: daysLeft !== null && daysLeft <= warn, amountAtRisk: daysLeft !== null && daysLeft < 0 ? round2(n(l.expected) * (reduce || 100) / 100) : 0 };
  });
  const stages = ['ready', 'encounter_only', 'held', 'on_draft_claim', 'approved_not_sent'];
  const missing = await q(ctx, `select n.id, n.number, n.service_date, n.member_id from o_note n where n.agency_id = $1 and n.deleted_at is null and n.status in ('signed', 'amended') and coalesce(n.billable, false) and n.service_line_id is null and not exists (select 1 from o_service_line l where l.note_id = n.id and l.deleted_at is null) and ${openNotes} order by n.service_date asc limit 500`, forNotes);
  return {
    asOf: day, summary: stages.map((stage) => { const mine = list.filter((l) => l.stage === stage); return { stage, charges: mine.length, amount: round2(mine.reduce((s, l) => s + n(l.charge), 0)), noRate: mine.filter((l) => l.charge === null).length }; }),
    deadlineRisk: { charges: list.filter((l) => l.atRisk).length, amount: round2(list.filter((l) => l.atRisk).reduce((s, l) => s + n(l.expected), 0)), pastDeadline: list.filter((l) => (l.daysToDeadline ?? 1) < 0).length, amountAtRisk: round2(list.reduce((s, l) => s + l.amountAtRisk, 0)) },
    signedNotesWithoutCharge: missing, charges: list,
  };
}

export async function holdsByReason(ctx: Ctx) {
  const day = today(ctx);
  const params: unknown[] = []; const open = mine(ctx, 'service_line', 'l.id', params, 1);
  const list = await q(ctx, `select coalesce(hold_reason, 'other') as reason, count(*)::int as charges, coalesce(sum(charge), 0)::float as amount, min(service_date) as oldest_service, min(updated_at) as held_since from o_service_line l where agency_id = $1 and deleted_at is null and status = 'held' and ${open} group by 1 order by charges desc`, params);
  const all = await q(ctx, `select r as reason, count(*)::int as charges from o_service_line l, unnest(coalesce(l.hold_reasons, '{}')) r where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' and ${open} group by 1 order by charges desc`, params);
  return { asOf: day, total: list.reduce((s, r) => s + r.charges, 0), amount: round2(list.reduce((s, r) => s + r.amount, 0)), byFirstReason: list.map((r): Row => ({ ...r, amount: round2(r.amount), oldestDays: r.oldest_service ? daysBetween(String(r.oldest_service), day) : null })), byAnyReason: all };
}

export async function authorizationUtilization(ctx: Ctx, options: { warnPercent?: number; warnDays?: number } = {}) {
  const day = today(ctx);
  const warnPercent = options.warnPercent ?? 80; const warnDays = options.warnDays ?? 30;
  const params: unknown[] = [day]; const open = mine(ctx, 'authorization', 'a.id', params, 1);
  const list = await q(ctx, `
    select a.id, a.number, a.plan_reference, a.member_id, (select last_name || ', ' || first_name from o_member m where m.id = a.member_id) as member, a.payer_id, (select name from o_payer p where p.id = a.payer_id) as payer,
           a.service_code, a.status, a.start_date, a.end_date, a.units_authorized::float as units_authorized, coalesce(a.units_used, 0)::float as units_used,
           (select coalesce(sum(l.units), 0)::float from o_service_line l where l.authorization_id = a.id and l.deleted_at is null and l.status = 'held') as units_held
      from o_authorization a where a.agency_id = $1 and a.deleted_at is null and a.status in ('approved', 'partial') and (a.end_date is null or a.end_date >= ($2::date - 30)) and ${open} order by a.end_date asc nulls last limit 2000`, params);
  return {
    asOf: day, warnPercent, warnDays,
    rows: list.map((a) => {
      const percent = a.units_authorized ? round2((a.units_used / a.units_authorized) * 100) : null;
      const daysLeft = a.end_date ? daysBetween(day, a.end_date) : null;
      return { ...a, units_remaining: a.units_authorized === null ? null : round2(a.units_authorized - a.units_used), percent_used: percent, days_left: daysLeft, flags: [percent !== null && percent >= 100 ? 'used_up' : percent !== null && percent >= warnPercent ? 'nearly_used' : null, daysLeft !== null && daysLeft < 0 ? 'expired' : daysLeft !== null && daysLeft <= warnDays ? 'ending_soon' : null].filter(Boolean) };
    }),
  };
}

/** The month-end checklist: everything that should be worked or knowingly accepted before the month is closed. */
export async function periodChecklist(ctx: Ctx, period: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw badRequest('Give the month as YYYY-MM, for example 2026-12.');
  const from = `${period}-01`;
  const d = new Date(`${from}T00:00:00Z`);
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const settings = billingSettings(ctx);
  const one = async (sql: string, params: unknown[] = [from, to]) => (await q<{ count: number }>(ctx, sql, params))[0]!.count;
  const items = [
    { key: 'notes_without_charge', label: 'Signed billable notes with no charge', count: await one(`select count(*)::int as count from o_note n where n.agency_id = $1 and n.deleted_at is null and n.status in ('signed', 'amended') and coalesce(n.billable, false) and n.service_date between $2 and $3 and not exists (select 1 from o_service_line l where l.note_id = n.id and l.deleted_at is null)`) },
    { key: 'held_charges', label: 'Charges on hold', count: await one(`select count(*)::int as count from o_service_line where agency_id = $1 and deleted_at is null and status = 'held' and service_date between $2 and $3`) },
    { key: 'ready_charges', label: 'Charges ready but not on a claim', count: await one(`select count(*)::int as count from o_service_line where agency_id = $1 and deleted_at is null and status in ('ready', 'encounter_only') and claim_id is null and service_date between $2 and $3`) },
    { key: 'draft_claims', label: 'Draft claims', count: await one(`select count(*)::int as count from o_claim where agency_id = $1 and deleted_at is null and status = 'draft' and service_from between $2 and $3`) },
    { key: 'approved_not_sent', label: 'Approved claims not sent', count: await one(`select count(*)::int as count from o_claim where agency_id = $1 and deleted_at is null and status = 'approved' and service_from between $2 and $3`) },
    { key: 'rejected_claims', label: 'Rejected claims not corrected', count: await one(`select count(*)::int as count from o_claim where agency_id = $1 and deleted_at is null and status = 'rejected' and service_from between $2 and $3`) },
    { key: 'no_response', label: `Sent claims with no answer after ${count(settings.noResponseDays, 'day')}`, count: await one(`select count(*)::int as count from o_claim where agency_id = $1 and deleted_at is null and status in ('submitted', 'accepted') and submitted_at < $2::timestamptz`, [new Date(now().getTime() - settings.noResponseDays * 86400000).toISOString()]) },
    { key: 'unposted_remittance_lines', label: 'Remittance lines not posted or not matched', count: await one(`select count(*)::int as count from o_remittance_line rl join o_remittance r on r.id = rl.remittance_id where rl.agency_id = $1 and rl.deleted_at is null and not coalesce(rl.posted, false) and r.payment_date between $2 and $3`) },
    { key: 'unreconciled_remittances', label: 'Remittances not matched to a bank deposit', count: await one(`select count(*)::int as count from o_remittance where agency_id = $1 and deleted_at is null and coalesce(status, 'new') <> 'reconciled' and payment_date between $2 and $3`) },
    { key: 'open_follow_up', label: 'Open rejections, denials and underpayments', count: await one(`select count(*)::int as count from o_work_item where agency_id = $1 and deleted_at is null and status not in ('resolved', 'written_off') and received_on <= $2`, [to]) },
    { key: 'open_overpayments', label: 'Open overpayments', count: await one(`select count(*)::int as count from o_overpayment_case where agency_id = $1 and deleted_at is null and status in ('open', 'confirmed', 'notice_sent') and identified_on <= $2`, [to]) },
    { key: 'open_payment_batches', label: 'Payment batches not posted', count: await one(`select count(*)::int as count from o_payment_batch where agency_id = $1 and deleted_at is null and status = 'open' and deposit_date <= $2`, [to]) },
    { key: 'pending_write_offs', label: 'Write-offs waiting for approval', count: await one(`select count(*)::int as count from o_billing_transaction where agency_id = $1 and deleted_at is null and type = 'write_off' and status = 'pending_approval' and posted_on <= $2`, [to]) },
  ].map((item) => ({ ...item, done: item.count === 0 }));
  const record = (await rows(ctx, 'billing_period', 't.period = $2', [period], 'limit 1'))[0] ?? null;
  const activity = await activityByPeriod(ctx, { from, to });
  return { period, from, to, status: record?.status ?? 'open', closedAt: record?.closed_at ?? null, closedBy: record?.closed_by ?? null, acceptedExceptions: record?.accepted_exceptions ?? null, ready: items.every((i) => i.done), items, totals: activity.rows.find((r) => r.period === period) ?? null };
}

export async function closePeriod(ctx: Ctx, period: string, acceptedExceptions?: string | null) {
  const checklist = await periodChecklist(ctx, period);
  if (checklist.status === 'closed') throw badRequest(`${period} is already closed.`);
  if (checklist.to >= today(ctx)) throw badRequest('A month can be closed after it has ended.');
  if (!checklist.ready && !acceptedExceptions?.trim()) throw badRequest(`Some items are still open: ${checklist.items.filter((i) => !i.done).map((i) => `${i.label} (${i.count})`).join(', ')}. Work them, or say why they are accepted as they are.`);
  const data = { status: 'closed', checklist: checklist.items, accepted_exceptions: acceptedExceptions?.trim() || null, closed_by: ctx.user.id, closed_at: now().toISOString() };
  const existing = (await rows(ctx, 'billing_period', 't.period = $2', [period], 'limit 1'))[0];
  return existing ? update(ctx, 'billing_period', existing.id, data, 'Month closed') : create(ctx, 'billing_period', { period, ...data });
}

export async function reopenPeriod(ctx: Ctx, period: string, reason: string) {
  const existing = (await rows(ctx, 'billing_period', `t.period = $2 and t.status = 'closed'`, [period], 'limit 1'))[0];
  if (!existing) throw badRequest(`${period} is not closed.`);
  if (twoPeopleRequired(ctx) && existing.closed_by === ctx.user.id) throw forbidden('You closed this month, so someone else must reopen it.');
  return update(ctx, 'billing_period', existing.id, { status: 'open', reopened_by: ctx.user.id, reopened_at: now().toISOString(), reopen_reason: reason }, reason);
}

/** The billing home screen: where every charge and claim stands, and what needs attention first. */
export async function dashboard(ctx: Ctx, options: { from?: string; to?: string } = {}) {
  const [from, to] = defaultRange(ctx, options.from, options.to);
  const day = today(ctx);
  const settings = billingSettings(ctx);
  const [lineStatus, claimStatus, followUp, remits, pending, aging, dar, clean, denial] = await Promise.all([
    q(ctx, `select status, count(*)::int as count, coalesce(sum(charge), 0)::float as charge, coalesce(sum(expected), 0)::float as expected, coalesce(sum(balance), 0)::float as balance, count(*) filter (where charge is null)::int as no_rate from o_service_line where agency_id = $1 and deleted_at is null and service_date between $2 and $3 group by 1`, [from, to]),
    q(ctx, `select status, count(*)::int as count, coalesce(sum(total_charge), 0)::float as charge, coalesce(sum(balance), 0)::float as balance from o_claim where agency_id = $1 and deleted_at is null and coalesce(service_from, agency_day(agency_id, created_at)) between $2 and $3 group by 1`, [from, to]),
    q(ctx, `select type, count(*)::int as count, coalesce(sum(amount), 0)::float as amount, count(*) filter (where deadline is not null and deadline <= ($2::date + 14))::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and status not in ('resolved', 'written_off') group by 1`, [day]),
    q(ctx, `select coalesce(status, 'new') as status, count(*)::int as count, coalesce(sum(unposted), 0)::float as unposted from o_remittance where agency_id = $1 and deleted_at is null and coalesce(status, 'new') <> 'reconciled' group by 1`),
    q(ctx, `select count(*)::int as count, coalesce(sum(amount), 0)::float as amount from o_billing_transaction where agency_id = $1 and deleted_at is null and type = 'write_off' and status = 'pending_approval'`),
    arAging(ctx), daysInAr(ctx), cleanClaimRate(ctx, { from, to }), denialReport(ctx, { from, to }),
  ]);
  const [risk] = await q(ctx, `select count(*)::int as count, coalesce(sum(expected), 0)::float as amount from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.status in ('ready', 'held', 'encounter_only') and l.claim_id is null and l.filing_deadline is not null and l.filing_deadline <= ($2::date + $3::int)`, [day, settings.filingWarnDays]);
  const [noResponse] = await q(ctx, `select count(*)::int as count, coalesce(sum(total_charge), 0)::float as amount from o_claim where agency_id = $1 and deleted_at is null and status in ('submitted', 'accepted') and submitted_at < $2::timestamptz`, [new Date(now().getTime() - settings.noResponseDays * 86400000).toISOString()]);
  return {
    from, to, asOf: day, charges: lineStatus, claims: claimStatus, followUp, remittancesToFinish: remits, writeOffsWaiting: pending[0],
    filingRisk: { charges: risk!.count, amount: round2(risk!.amount), withinDays: settings.filingWarnDays }, noResponse: { claims: noResponse!.count, amount: round2(noResponse!.amount), afterDays: settings.noResponseDays },
    aging: aging.totals, daysInAr: dar.daysInAr, daysToPayment: dar.daysToPayment, cleanClaimRate: clean.cleanClaimRate, firstPassAcceptanceRate: clean.firstPassAcceptanceRate, denialRate: denial.denialRate, topDenialReasons: denial.topReasons.slice(0, 5),
    ediMode: settings.edi.usageIndicator === 'P' ? 'production' : 'test',
  };
}

// ---------- Work queues ----------

export interface WorkQueue {
  key: string; stage: 'charges' | 'claims' | 'payer' | 'payments' | 'follow_up'; label: string; about: string; owner: string;
  count: number; amount: number; oldest: string | null; dueSoon: number; overdue: number; children?: Array<{ key: string; label: string; count: number; amount: number; oldest: string | null }>;
}

/**
 * Every billing work queue with its count, the money at stake and its oldest item, in the order money moves
 * (charges, claims, the payer's answer, payments, follow-up). Modelled on revenue-cycle work queues: one row per queue,
 * empty queues included so the screen can hide or show them.
 */
export async function workQueues(ctx: Ctx): Promise<{ asOf: string; atStake: number; queues: WorkQueue[] }> {
  const day = today(ctx);
  const s = billingSettings(ctx);
  const one = async (sql: string, params: unknown[] = []) => (await q<{ count: number; amount: number; oldest: string | null; due_soon?: number; overdue?: number }>(ctx, sql, params))[0]!;
  const base = (sql: string) => `select count(*)::int as count, coalesce(sum(${sql}), 0)::float as amount`;
  const noAnswerBefore = new Date(now().getTime() - s.noResponseDays * 86400000).toISOString();
  const [held, holdKids, deadline, ready, draft, approved, rejected, noAnswer, toSend, waiting999, toPost, unmatched, deposits, denials, under, appeals, writeOffs, overpay, balance] = await Promise.all([
    one(`${base('charge')}, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status = 'held'`),
    q<{ key: string; count: number; amount: number; oldest: string | null }>(ctx, `select coalesce(hold_reason, 'other') as key, count(*)::int as count, coalesce(sum(charge), 0)::float as amount, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status = 'held' group by 1 order by 2 desc`),
    one(`${base('coalesce(expected, charge)')}, min(filing_deadline)::text as oldest, count(*) filter (where filing_deadline < $2::date)::int as overdue from o_service_line where agency_id = $1 and deleted_at is null and status in ('ready', 'held', 'encounter_only') and claim_id is null and filing_deadline <= ($2::date + $3::int)`, [day, s.filingWarnDays]),
    one(`${base('charge')}, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status in ('ready', 'encounter_only') and claim_id is null`),
    one(`${base('total_charge')}, agency_day($1, min(created_at))::text as oldest from o_claim where agency_id = $1 and deleted_at is null and status = 'draft'`),
    one(`${base('total_charge')}, agency_day($1, min(approved_at))::text as oldest from o_claim where agency_id = $1 and deleted_at is null and status = 'approved'`),
    one(`${base('total_charge')}, agency_day($1, min(updated_at))::text as oldest from o_claim where agency_id = $1 and deleted_at is null and status = 'rejected'`),
    one(`${base('total_charge')}, agency_day($1, min(submitted_at))::text as oldest from o_claim where agency_id = $1 and deleted_at is null and status in ('submitted', 'accepted') and submitted_at < $2::timestamptz`, [noAnswerBefore]),
    one(`${base('total_charge')}, agency_day($1, min(created_at))::text as oldest from o_billing_batch where agency_id = $1 and deleted_at is null and status in ('prepared', 'failed')`),
    one(`${base('total_charge')}, agency_day($1, min(sent_at))::text as oldest from o_billing_batch where agency_id = $1 and deleted_at is null and status = 'transmitted'`),
    one(`${base('unposted')}, min(payment_date)::text as oldest from o_remittance where agency_id = $1 and deleted_at is null and coalesce(unposted, 0) <> 0`),
    one(`${base('paid')}, agency_day($1, min(created_at))::text as oldest from o_remittance_line where agency_id = $1 and deleted_at is null and not coalesce(posted, false) and (claim_id is null or service_line_id is null)`),
    one(`${base('total_paid')}, min(payment_date)::text as oldest from o_remittance where agency_id = $1 and deleted_at is null and coalesce(status, 'new') <> 'reconciled' and coalesce(unposted, 0) = 0`),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and type in ('denial', 'rejection', 'no_response') and status in ('open', 'working', 'resubmitted')`, [day]),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and type = 'underpayment' and status in ('open', 'working', 'resubmitted')`, [day]),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and status = 'appealed' or (agency_id = $1 and deleted_at is null and type in ('appeal', 'dispute') and status not in ('resolved', 'written_off'))`, [day]),
    one(`${base('abs(amount)')}, agency_day($1, min(created_at))::text as oldest from o_billing_transaction where agency_id = $1 and deleted_at is null and type = 'write_off' and status = 'pending_approval'`),
    one(`${base('amount')}, min(identified_on)::text as oldest, count(*) filter (where return_by between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where return_by < $2::date)::int as overdue from o_overpayment_case where agency_id = $1 and deleted_at is null and status in ('open', 'confirmed', 'notice_sent')`, [day]),
    one(`${base('balance')}, agency_day($1, min(adjudicated_at))::text as oldest from o_claim where agency_id = $1 and deleted_at is null and status = 'adjudicated' and balance > 0.005`),
  ]);
  const noElig = await eligibilityNoAnswer(ctx);
  // One charge or claim can sit in several queues (on hold and near its deadline; denied and with money open). The total counts it once.
  const [stake] = await q<{ total: number }>(ctx, `select (
      (select coalesce(sum(coalesce(charge, expected, 0)), 0) from o_service_line where agency_id = $1 and deleted_at is null and claim_id is null
          and (status = 'held' or (status in ('ready', 'encounter_only') and filing_deadline <= ($2::date + $3::int))))
      + (select coalesce(sum(case when c.status in ('adjudicated', 'closed') then coalesce(c.balance, 0) else coalesce(c.total_charge, 0) end), 0) from o_claim c where c.agency_id = $1 and c.deleted_at is null
          and (c.status in ('draft', 'approved', 'rejected') or (c.status in ('submitted', 'accepted') and c.submitted_at < $4::timestamptz) or (c.status = 'adjudicated' and c.balance > 0.005)
            or exists (select 1 from o_work_item w where w.claim_id = c.id and w.deleted_at is null and w.status in ('open', 'working', 'resubmitted', 'appealed'))))
    )::float as total`, [day, s.filingWarnDays, noAnswerBefore]);
  const row = (key: string, stage: WorkQueue['stage'], label: string, about: string, owner: string, r: { count: number; amount: number; oldest: string | null; due_soon?: number; overdue?: number }, extra: Partial<WorkQueue> = {}): WorkQueue =>
    ({ key, stage, label, about, owner, count: r.count, amount: round2(r.amount), oldest: r.oldest, dueSoon: r.due_soon ?? 0, overdue: r.overdue ?? 0, ...extra });
  return {
    asOf: day, atStake: round2(stake!.total),
    queues: [
      row('held', 'charges', 'Charges on hold', 'Stopped by a check. Most clear by themselves once the owner saves the fix.', 'Billing specialist and the hold’s owner', held, { children: holdKids.map((k) => ({ key: k.key, label: k.key, count: k.count, amount: round2(k.amount), oldest: k.oldest })) }),
      row('deadline', 'charges', 'Near the filing deadline', `Unbilled charges due within ${count(s.filingWarnDays, 'day')}. Oldest shows the earliest deadline.`, 'Billing specialist', deadline),
      row('eligibility', 'charges', 'Eligibility checks with no answer', 'Members in a billing eligibility batch whose check got no answer. Their charges stay on hold until coverage is confirmed.', 'Intake coordinator', { count: noElig.count, amount: 0, oldest: noElig.oldest }),
      row('ready', 'charges', 'Ready to bill', 'Passed every check; waiting to be put on a claim.', 'Billing specialist', ready),
      row('draft', 'claims', 'Draft claims to approve', 'Need a person to read the checks and confirm the release statement.', 'Billing approver', draft),
      row('approved', 'claims', 'Approved, not sent', 'Waiting for a batch, a website entry or the mail.', 'Billing specialist', approved),
      row('batches', 'claims', 'Batches not sent', 'Prepared files waiting to be sent or uploaded, and files that failed to send.', 'Billing specialist', toSend),
      row('waiting999', 'payer', 'Waiting for the file acknowledgment (999)', 'Sent files the payer has not acknowledged.', 'Billing specialist', waiting999),
      row('rejected', 'payer', 'Rejected claims', 'Turned back before processing. Correct and send again as the same claim.', 'Billing specialist', rejected),
      row('no_answer', 'payer', `No answer after ${count(s.noResponseDays, 'day')}`, 'Sent claims with no decision. Check status with the payer.', 'Billing specialist', noAnswer),
      row('to_post', 'payments', 'Remittances to post', 'Payer payments not fully posted to the ledger.', 'Payment poster', toPost),
      row('unmatched', 'payments', 'Remittance lines with no match', 'Lines the payer sent that did not match a claim and charge.', 'Payment poster', unmatched),
      row('deposits', 'payments', 'Not matched to a bank deposit', 'Posted remittances still waiting for their deposit.', 'Payment poster', deposits),
      row('denials', 'follow_up', 'Denials and rejections to work', 'Open follow-up with the payer’s reason, the amount and the deadline.', 'Billing specialist', denials),
      row('underpaid', 'follow_up', 'Underpayments', 'Paid less than the contract rate.', 'Billing specialist', under),
      row('appeals', 'follow_up', 'Appeals and disputes in progress', 'Waiting for the payer’s decision on an appeal or dispute.', 'Billing specialist', appeals),
      row('balance', 'follow_up', 'Processed claims with money open', 'The payer decided, but part of the charge is still unpaid.', 'Billing specialist', balance),
      row('write_offs', 'follow_up', 'Write-offs waiting for approval', 'Need a second person with write-off rights.', 'Billing manager', writeOffs),
      row('overpayments', 'follow_up', 'Overpayments to return', 'Money paid in error. Oldest shows when it was found; due counts use the return-by date.', 'Agency administrator', overpay),
    ],
  };
}
