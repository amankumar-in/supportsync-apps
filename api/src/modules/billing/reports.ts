// Work queues and holds. The month end is in month-checklist.ts and month-end.ts, and billing's reports are in the report library (modules/reports).
import { blockers } from './blockers.js';
import { payerDaysSql } from './payer-rules.js';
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

// ---------- Work queues ----------

export interface WorkQueue {
  key: string; stage: 'charges' | 'claims' | 'payer' | 'payments' | 'follow_up'; label: string; about: string; owner: string;
  count: number; amount: number; oldest: string | null; dueSoon: number; overdue: number; children?: Array<{ key: string; label: string; count: number; amount: number; oldest: string | null; /** Its hold reason. */ reason?: string; /** One problem that holds many charges, with who puts it right. */ title?: string; owner?: string | null; staff?: string | null; payer?: string | null }>;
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
  const unanswered = `from o_claim_submission s join o_billing_batch b on b.id = s.batch_record_id and b.agency_id = s.agency_id where s.agency_id = $1 and s.deleted_at is null and s.status = 'transmitted' and s.ack_277_at is null and b.deleted_at is null and b.status = 'transmitted'`;
  // A payer may have its own days, by a dated payer rule.
  const WARN = payerDaysSql('filing_alert', 'o_service_line.payer_id', '$2', '$3'); const late = (at: string, agencyDays: string) => `c.submitted_at < ${at}::timestamptz - make_interval(days => ${payerDaysSql('no_response', 'c.payer_id', `agency_day($1, ${at}::timestamptz)`, agencyDays)})`; const at = now().toISOString();
  const [held, holdKids, deadline, ready, draft, draftErrors, approved, rejected, noAnswer, toSend, sendFailed, waiting999, toPost, unmatched, deposits, denials, under, appeals, writeOffs, overpay, balance] = await Promise.all([
    one(`${base('charge')}, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status = 'held'`),
    // One provider's enrollment or one contract can hold most of the money: it stands as one line with its name and owner. Everything else stands under its hold reason. Each charge counts once.
    q<{ key: string; reason: string; problem: string | null; count: number; amount: number; oldest: string | null }>(ctx, `select coalesce(p.problem, l.hold_reason, 'other') as key, coalesce(min(l.hold_reason), 'other') as reason, p.problem, count(*)::int as count, coalesce(sum(l.charge), 0)::float as amount, min(l.service_date)::text as oldest
        from o_service_line l left join lateral (select f.problem from billing_fix f where f.line_id = l.id and ((l.hold_reason = 'provider_not_enrolled' and f.problem like 'enrollment:%') or (l.hold_reason in ('rate_not_set', 'setup_incomplete', 'unit_rule_unconfirmed', 'payer_rule_missing') and f.problem like 'contract:%')) order by f.problem limit 1) p on true
       where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' group by 1, p.problem order by 4 desc, 1`),
    one(`${base('coalesce(expected, charge)')}, min(filing_deadline)::text as oldest, count(*) filter (where filing_deadline < $2::date)::int as overdue from o_service_line where agency_id = $1 and deleted_at is null and status in ('ready', 'held', 'encounter_only') and claim_id is null and filing_deadline <= ($2::date + ${WARN})`, [day, s.filingWarnDays]),
    one(`${base('charge')}, min(service_date)::text as oldest from o_service_line where agency_id = $1 and deleted_at is null and status = 'ready' and claim_id is null${s.chargeApproval ? ' and approved_at is not null' : ''}`),
    claims("c.status = 'draft' and c.scrub_passed", 'created_at'),
    claims("c.status = 'draft' and c.scrub_passed is not true", 'created_at'),
    claims("c.status = 'approved'", 'approved_at'),
    claims("c.status = 'rejected'", 'updated_at'),
    claims(`c.status in ('submitted', 'accepted') and ${late('$2', '$3')}`, 'submitted_at', [at, s.noResponseDays]),
    one(`${base('total_charge')}, agency_day($1, min(created_at))::text as oldest from o_billing_batch where agency_id = $1 and deleted_at is null and status in ('prepared', 'stopped')`),
    one(`${base('total_charge')}, agency_day($1, min(created_at))::text as oldest from o_billing_batch where agency_id = $1 and deleted_at is null and status in ('failed', 'rejected')`),
    // A file waits only while a claim in it has no answer of any kind, and only for what is still open on those claims.
    one(`select count(*)::int as count, ${openOn(`c.status = 'submitted' and exists(select 1 ${unanswered} and s.claim_id = c.id)`)} as amount, agency_day($1, min(f.sent_at))::text as oldest from o_billing_batch f where f.agency_id = $1 and exists(select 1 ${unanswered} and b.id = f.id and exists(select 1 from o_claim c where c.id = s.claim_id and c.agency_id = $1 and c.deleted_at is null and c.status = 'submitted'))`),
    one(`${base('unposted')}, min(payment_date)::text as oldest from o_remittance where agency_id = $1 and deleted_at is null and to_post`),
    one(`${base('paid')}, agency_day($1, min(created_at))::text as oldest from o_remittance_line where agency_id = $1 and deleted_at is null and not coalesce(posted, false) and (claim_id is null or service_line_id is null)`),
    one(`${base('total_paid')}, min(payment_date)::text as oldest from o_remittance where agency_id = $1 and deleted_at is null and coalesce(status, 'new') <> 'reconciled'`),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and type = 'denial' and status in ('open', 'working', 'resubmitted')`, [day]),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and type = 'underpayment' and status in ('open', 'working', 'resubmitted')`, [day]),
    one(`${base('amount')}, min(received_on)::text as oldest, count(*) filter (where deadline between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where deadline < $2::date)::int as overdue from o_work_item where agency_id = $1 and deleted_at is null and status = 'appealed'`, [day]),
    one(`${base('abs(amount)')}, agency_day($1, min(created_at))::text as oldest from o_billing_transaction where agency_id = $1 and deleted_at is null and type = 'write_off' and status = 'pending_approval'`),
    one(`${base('amount - coalesce(recouped, 0)')}, min(identified_on)::text as oldest, count(*) filter (where return_by between $2::date and $2::date + 14)::int as due_soon, count(*) filter (where return_by < $2::date)::int as overdue from o_overpayment_case where agency_id = $1 and deleted_at is null and status in ('open', 'confirmed', 'notice_sent')`, [day]),
    claims("c.status = 'adjudicated' and c.balance > 0.005", 'adjudicated_at'),
  ]);
  const noElig = await eligibilityNoAnswer(ctx); const shared = holdKids.flatMap((k) => (k.problem ? [k.problem] : [])); const problems = new Map((shared.length ? await blockers(ctx, { keys: shared }) : []).map((b) => [b.key, b]));
  // One charge or claim can sit in several queues (on hold and near its deadline; denied and with money open). The total counts it once.
  const [stake] = await q<{ total: number }>(ctx, `select (
      (select coalesce(sum(coalesce(charge, expected, 0)), 0) from o_service_line where agency_id = $1 and deleted_at is null and claim_id is null
          and status in ('held', 'ready', 'encounter_only'))
      + ${openOn(`(c.status in ('draft', 'approved', 'rejected') or (c.status in ('submitted', 'accepted') and ${late('$2', '$3')}) or (c.status = 'adjudicated' and c.balance > 0.005)
            or exists (select 1 from o_work_item w where w.claim_id = c.id and w.deleted_at is null and w.status in ('open', 'working', 'resubmitted', 'appealed')))`)}
    )::float as total`, [at, s.noResponseDays]);
  const row = (key: string, stage: WorkQueue['stage'], label: string, about: string, owner: string, r: { count: number; amount: number; oldest: string | null; due_soon?: number; overdue?: number }, extra: Partial<WorkQueue> = {}): WorkQueue =>
    ({ key, stage, label, about, owner, count: r.count, amount: round2(r.amount), oldest: r.oldest, dueSoon: r.due_soon ?? 0, overdue: r.overdue ?? 0, ...extra });
  return {
    asOf: day, atStake: round2(stake!.total),
    queues: [
      row('held', 'charges', 'Charges on hold', 'Held by a check. Most holds clear automatically once the owner saves the fix.', 'Billing specialist and the hold’s owner', held, { children: holdKids.map((k) => { const b = k.problem ? problems.get(k.problem) : undefined; return { key: k.key, label: k.key, count: k.count, amount: round2(k.amount), oldest: k.oldest, reason: k.reason, ...(b ? { title: b.title, owner: b.owner, staff: b.kind === 'enrollment' ? b.user_id : null, payer: b.payer_id } : {}) }; }) }),
      row('deadline', 'charges', 'Near the filing deadline', `Unbilled charges due within ${count(s.filingWarnDays, 'day')}. Oldest shows the earliest deadline.`, 'Billing specialist', deadline),
      row('eligibility', 'charges', 'Eligibility checks with no answer', 'Members in a billing eligibility batch whose check got no answer. Their charges stay on hold until coverage is confirmed.', 'Intake coordinator', { count: noElig.count, amount: 0, oldest: noElig.oldest }),
      row('ready', 'charges', 'Ready to bill', 'Passed every check; waiting to be put on a claim.', 'Billing specialist', ready),
      row('draft', 'claims', 'Draft claims to approve', 'Someone must review the checks and confirm the release statement.', 'Billing approver', draft),
      row('draft_errors', 'claims', 'Draft claims to fix', 'The checks found errors. They cannot be approved until these are put right.', 'Billing specialist', draftErrors),
      row('approved', 'claims', 'Approved, not sent', 'Waiting for a batch, a website entry or the mail.', 'Billing specialist', approved),
      row('batches', 'claims', 'Batches not sent', 'Prepared files waiting to be sent or uploaded.', 'Billing specialist', toSend),
      row('batch_problems', 'claims', 'Batches that failed or were refused', 'Files that did not go out, or that the payer refused.', 'Billing specialist', sendFailed),
      row('waiting999', 'payer', 'Waiting for the file acknowledgment (999)', 'Sent files the payer has not acknowledged.', 'Billing specialist', waiting999),
      row('rejected', 'payer', 'Rejected claims', 'Rejected before processing. Correct and resend as the same claim.', 'Billing specialist', rejected),
      row('no_answer', 'payer', `No answer after ${count(s.noResponseDays, 'day')}`, 'Sent claims with no decision, after the payer’s own days where a payer rule gives them. Check status with the payer.', 'Billing specialist', noAnswer),
      row('to_post', 'payments', 'Remittances to post', 'Payer payments not fully posted to the ledger.', 'Payment poster', toPost),
      row('unmatched', 'payments', 'Unmatched remittance lines', 'Lines the payer sent that did not match a claim and charge.', 'Payment poster', unmatched),
      row('deposits', 'payments', 'Not matched to a bank deposit', 'Remittances still waiting for their deposit.', 'Payment poster', deposits),
      row('denials', 'follow_up', 'Denials to work', 'Claims the payer processed but didn’t pay, with the payer’s reason, amount, and deadline.', 'Billing specialist', denials),
      row('underpaid', 'follow_up', 'Underpayments', 'Paid less than the contract rate.', 'Billing specialist', under),
      row('appeals', 'follow_up', 'Appeals and disputes in progress', 'Waiting for the payer’s decision on an appeal or dispute.', 'Billing specialist', appeals),
      row('balance', 'follow_up', 'Processed claims with open balances', 'The payer decided, but part of the charge is still unpaid.', 'Billing specialist', balance),
      row('write_offs', 'follow_up', 'Write-offs waiting for approval', 'Need a second person with write-off rights.', 'Billing manager', writeOffs),
      row('overpayments', 'follow_up', 'Overpayments to return', 'Money paid in error. Oldest is by date found; due counts use the return-by date.', 'Agency administrator', overpay),
    ],
  };
}
