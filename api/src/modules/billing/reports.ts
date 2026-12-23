// Work queues, holds and the month-end checklist. Billing's reports are in the report library (modules/reports).
import { openOn } from './figures.js';
import { mine } from './access.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { daysBetween } from './deadlines.js';
import { eligibilityNoAnswer } from './eligibility-batch.js';
import { billingSettings, create, round2, rows, today, twoPeopleRequired, update, type Row } from './store.js';

const q = <T = Row>(ctx: Ctx, sql: string, params: unknown[] = []) => query<T>(sql, [ctx.agency.id, ...params]);

/** Held charges by their first reason, for the billing home and the Charges page. */
export async function holdsByReason(ctx: Ctx) {
  const day = today(ctx);
  const params: unknown[] = []; const open = mine(ctx, 'service_line', 'l.id', params, 1);
  const list = await q(ctx, `select coalesce(hold_reason, 'other') as reason, count(*)::int as charges, coalesce(sum(charge), 0)::float as amount, min(service_date) as oldest_service, min(updated_at) as held_since from o_service_line l where agency_id = $1 and deleted_at is null and status = 'held' and ${open} group by 1 order by charges desc`, params);
  const all = await q(ctx, `select r as reason, count(*)::int as charges from o_service_line l, unnest(coalesce(l.hold_reasons, '{}')) r where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' and ${open} group by 1 order by charges desc`, params);
  return { asOf: day, total: list.reduce((s, r) => s + r.charges, 0), amount: round2(list.reduce((s, r) => s + r.amount, 0)), byFirstReason: list.map((r): Row => ({ ...r, amount: round2(r.amount), oldestDays: r.oldest_service ? daysBetween(String(r.oldest_service), day) : null })), byAnyReason: all };
}

/** The month-end checklist: everything that should be worked or knowingly accepted before the month is closed. */
export async function periodChecklist(ctx: Ctx, period: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw badRequest('Give the month as YYYY-MM, for example 2026-12.');
  const from = `${period}-01`;
  const d = new Date(`${from}T00:00:00Z`);
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const settings = billingSettings(ctx);
  const one = async (sql: string, params: unknown[] = [from, to]) => (await openTags('billing', () => q<{ count: number }>(ctx, sql, params)))[0]!.count;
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
  return { period, from, to, status: record?.status ?? 'open', closedAt: record?.closed_at ?? null, closedBy: record?.closed_by ?? null, acceptedExceptions: record?.accepted_exceptions ?? null, ready: items.every((i) => i.done), items };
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
  /** Claims in one state, with the money still open on them: a charge that two payers have counts once. */
  const claims = (which: string, since: string, params: unknown[] = []) => one(`select count(*)::int as count, ${openOn(which)} as amount, agency_day($1, min(c.${since}))::text as oldest from o_claim c where c.agency_id = $1 and c.deleted_at is null and ${which}`, params);
  const noAnswerBefore = new Date(now().getTime() - s.noResponseDays * 86400000).toISOString();
  const [held, holdKids, deadline, ready, draft, approved, rejected, noAnswer, toSend, waiting999, toPost, unmatched, deposits, denials, under, appeals, writeOffs, overpay, balance] = await Promise.all([
    one(`${base('charge')}, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status = 'held'`),
    q<{ key: string; count: number; amount: number; oldest: string | null }>(ctx, `select coalesce(hold_reason, 'other') as key, count(*)::int as count, coalesce(sum(charge), 0)::float as amount, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status = 'held' group by 1 order by 2 desc`),
    one(`${base('coalesce(expected, charge)')}, min(filing_deadline)::text as oldest, count(*) filter (where filing_deadline < $2::date)::int as overdue from o_service_line where agency_id = $1 and deleted_at is null and status in ('ready', 'held', 'encounter_only') and claim_id is null and filing_deadline <= ($2::date + $3::int)`, [day, s.filingWarnDays]),
    one(`${base('charge')}, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status in ('ready', 'encounter_only') and claim_id is null`),
    claims("c.status = 'draft'", 'created_at'),
    claims("c.status = 'approved'", 'approved_at'),
    claims("c.status = 'rejected'", 'updated_at'),
    claims("c.status in ('submitted', 'accepted') and c.submitted_at < $2::timestamptz", 'submitted_at', [noAnswerBefore]),
    one(`${base('total_charge')}, agency_day($1, min(created_at))::text as oldest from o_billing_batch where agency_id = $1 and deleted_at is null and status in ('prepared', 'failed')`),
    one(`${base('total_charge')}, agency_day($1, min(sent_at))::text as oldest from o_billing_batch where agency_id = $1 and deleted_at is null and status = 'transmitted'`),
    one(`${base('unposted')}, min(payment_date)::text as oldest from o_remittance where agency_id = $1 and deleted_at is null and to_post`),
    one(`${base('paid')}, agency_day($1, min(created_at))::text as oldest from o_remittance_line where agency_id = $1 and deleted_at is null and not coalesce(posted, false) and (claim_id is null or service_line_id is null)`),
    one(`${base('total_paid')}, min(payment_date)::text as oldest from o_remittance where agency_id = $1 and deleted_at is null and coalesce(status, 'new') <> 'reconciled' and coalesce(unposted, 0) = 0`),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and type = 'denial' and status in ('open', 'working', 'resubmitted')`, [day]),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and type = 'underpayment' and status in ('open', 'working', 'resubmitted')`, [day]),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and status = 'appealed' or (agency_id = $1 and deleted_at is null and type in ('appeal', 'dispute') and status not in ('resolved', 'written_off'))`, [day]),
    one(`${base('abs(amount)')}, agency_day($1, min(created_at))::text as oldest from o_billing_transaction where agency_id = $1 and deleted_at is null and type = 'write_off' and status = 'pending_approval'`),
    one(`${base('amount')}, min(identified_on)::text as oldest, count(*) filter (where return_by between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where return_by < $2::date)::int as overdue from o_overpayment_case where agency_id = $1 and deleted_at is null and status in ('open', 'confirmed', 'notice_sent')`, [day]),
    claims("c.status = 'adjudicated' and c.balance > 0.005", 'adjudicated_at'),
  ]);
  const noElig = await eligibilityNoAnswer(ctx);
  // One charge or claim can sit in several queues (on hold and near its deadline; denied and with money open). The total counts it once.
  const [stake] = await q<{ total: number }>(ctx, `select (
      (select coalesce(sum(coalesce(charge, expected, 0)), 0) from o_service_line where agency_id = $1 and deleted_at is null and claim_id is null
          and (status = 'held' or (status in ('ready', 'encounter_only') and filing_deadline <= ($2::date + $3::int))))
      + ${openOn(`(c.status in ('draft', 'approved', 'rejected') or (c.status in ('submitted', 'accepted') and c.submitted_at < $4::timestamptz) or (c.status = 'adjudicated' and c.balance > 0.005)
            or exists (select 1 from o_work_item w where w.claim_id = c.id and w.deleted_at is null and w.status in ('open', 'working', 'resubmitted', 'appealed')))`)}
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
      row('denials', 'follow_up', 'Denials to work', 'Claims the payer processed and did not pay, with its reason, the amount and the deadline.', 'Billing specialist', denials),
      row('underpaid', 'follow_up', 'Underpayments', 'Paid less than the contract rate.', 'Billing specialist', under),
      row('appeals', 'follow_up', 'Appeals and disputes in progress', 'Waiting for the payer’s decision on an appeal or dispute.', 'Billing specialist', appeals),
      row('balance', 'follow_up', 'Processed claims with money open', 'The payer decided, but part of the charge is still unpaid.', 'Billing specialist', balance),
      row('write_offs', 'follow_up', 'Write-offs waiting for approval', 'Need a second person with write-off rights.', 'Billing manager', writeOffs),
      row('overpayments', 'follow_up', 'Overpayments to return', 'Money paid in error. Oldest shows when it was found; due counts use the return-by date.', 'Agency administrator', overpay),
    ],
  };
}
