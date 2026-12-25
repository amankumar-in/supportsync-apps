// Remittances: recording what a payer paid and decided, matching it to claims and charges, posting
// it to the ledger, and opening follow-up for denials, underpayments and money taken back.
import { holdersOf } from '../../platform/by-role.js';
import { usDay, usMonth } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { fieldError } from './access.js';
import { lineCode } from './checks.js';
import { codeMeaning, primeCodeSets } from './code-sets.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, fits } from '../../lib/errors.js';
import { agencyPicklists } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createSecondaryClaim, linesAsSent, loadClaimLines, recomputeClaim } from './claims.js';
import { addDays } from './deadlines.js';
import { causeFromCategory, playbookFor, ways } from './denials.js';
import type { Remit835, RemitClaim } from './edi835.js';
import type { Adjustment } from './edi837.js';
import { nextMonth } from './month-figures.js';
import { allocate, planLine, type PostingPlan } from './posting-rules.js';
import { postingActions } from './posting-setup.js';
import { CLP_STATUS, PLB_REASON, carcText } from './reference.js';
import { needSecond } from './second-person.js';
import { billingSettings, create, find, get, isoDate, logBilling, modifiersOf, n, round2, rows, sha256, today, twoPeopleRequired, update, type Row } from './store.js';
import { remittanceDay } from './remittance-dates.js';

/** Money a payer took back, set against the claim's open overpayments, oldest first. A case is settled only when all of it is back. False when none was open. */
async function takeBack(ctx: Ctx, claimId: string, amount: number, on: string, remittanceId: string): Promise<boolean> {
  const open = await rows(ctx, 'overpayment_case', `t.claim_id = $2 and t.status in ('open', 'confirmed', 'notice_sent')`, [claimId], 'order by t.identified_on, t.number');
  let taken = amount;
  for (const c of open) {
    if (taken <= 0.005) break;
    const due = round2(n(c.amount) - n(c.recouped)); const part = Math.min(due, taken); taken = round2(taken - part); const all = due - part <= 0.005;
    await update(ctx, 'overpayment_case', c.id, { recouped: round2(n(c.recouped) + part), remittance_id: remittanceId, ...(all ? { status: 'recouped', returned_on: on, return_method: 'Recouped by the payer on a later remittance' } : {}) }, all ? 'Recouped by the payer' : `The payer took back ${part.toFixed(2)}; ${round2(due - part).toFixed(2)} is still to return`);
  }
  // What the payer took beyond the open cases is said on the last of them, so that it stands with the claim and not in the ledger alone.
  const last = open[open.length - 1];
  if (last && taken > 0.005) await update(ctx, 'overpayment_case', last.id, { remittance_id: remittanceId }, `The payer took back ${taken.toFixed(2)} more than was open on this claim. The amount stands in the ledger and on no case.`);
  return open.length > 0;
}

export async function safePick(ctx: Ctx, list: string, value: string | null, fallback: string | null = null): Promise<string | null> {
  if (!value) return null;
  const options = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === list)?.options ?? [];
  const ok = (v: string | null) => Boolean(v) && options.some((o) => o.value === v && o.active !== false);
  return ok(value) ? value : ok(fallback) ? fallback : null;
}

/** Closing a month closes every month before it, also those of the time before the agency started closing. Answers with the day the entry gets in the ledger. */
export async function assertPeriodOpen(ctx: Ctx, date: string): Promise<string> {
  const [closed] = await rows(ctx, 'billing_period', `t.period >= $2 and t.status = 'closed'`, [date.slice(0, 7)], 'order by t.period desc limit 1');
  if (!closed) return date;
  // The agency may let late entries go to the first day of the month that is open (CUST-188). Dates of receipt and service stay as they were.
  if (billingSettings(ctx).lateEntries === 'move') return `${nextMonth(String(closed.period))}-01`;
  throw badRequest(`${usMonth(date)} is closed. Use a posting date in an open month, or ask an administrator to reopen the month.`);
}

/** Payer money that is on no charge yet (payer-credit.ts). It counts as posted on the remittance it came with. */
registerDdl(
  `create table if not exists payer_credit (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, number text not null, payer_id uuid not null, remittance_id uuid, amount numeric not null, left_amount numeric not null, received_on date not null,
     kind text not null, reference text, comment text not null, created_by text not null, created_by_name text not null, created_at timestamptz not null)`,
  `create unique index if not exists payer_credit_number on payer_credit (agency_id, number)`,
  `create index if not exists payer_credit_payer on payer_credit (agency_id, payer_id)`,
  `create table if not exists payer_credit_move (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, credit_id uuid not null references payer_credit(id) on delete cascade, kind text not null, amount numeric not null, reason text not null, service_line_id uuid, other_credit_id uuid,
     status text not null default 'done', by_id text not null, by_name text not null, at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz, decision_note text, method text, sent_on date, proof text)`,
  `create index if not exists payer_credit_move_credit on payer_credit_move (credit_id)`,
);

/** Brings a charge's paid, adjusted and balance amounts up to date from the ledger. */
export async function recomputeLine(ctx: Ctx, lineId: string, result?: string | null): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId);
  const tx = await query<{ type: string; total: number }>(`select type, coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and service_line_id = $2 and status = 'posted' group by type`, [ctx.agency.id, lineId]);
  const sum = (...types: string[]) => round2(tx.filter((t) => types.includes(t.type)).reduce((s, t) => s + t.total, 0));
  const paid = sum('payment', 'recoupment', 'patient_payment', 'refund');
  const adjusted = sum('adjustment', 'other_adjustment');
  const writtenOff = sum('write_off');
  const balance = round2(n(line.charge) - paid - adjusted - writtenOff);
  const outcome = result === undefined ? (line.result as string | null) : result;
  const patch: Row = { paid, adjusted, written_off: writtenOff, patient_responsibility: sum('patient_responsibility'), balance, result: outcome ?? null };
  if (!['non_billable', 'ready', 'held', 'encounter_only'].includes(String(line.status)) || line.claim_id) {
    if (line.voided_at) patch.status = 'non_billable';
    // A charge billed to the member never goes on a claim: it is "billed to the member" until the member has paid it.
    else if (line.self_pay && !line.claim_id) patch.status = writtenOff > 0 && balance <= 0.005 ? 'written_off' : balance <= 0.005 && tx.length > 0 ? 'paid' : 'member_bill';
    else if (writtenOff > 0 && balance <= 0.005) patch.status = 'written_off';
    else if (outcome === 'denied' && paid === 0) patch.status = 'denied';
    else if (balance <= 0.005 && (tx.length > 0 || outcome === 'zero_pay_encounter')) patch.status = 'paid';
    else patch.status = 'on_claim';
  }
  return update(ctx, 'service_line', lineId, patch);
}

export async function postEntry(ctx: Ctx, data: Row): Promise<RecordRow> {
  return create(ctx, 'billing_transaction', { status: 'posted', ...data });
}

async function openWorkItem(ctx: Ctx, input: { type: string; claim: Row; lineId: string | null; remittanceLineId: string | null; submissionId?: string | null; codes: string; text: string; rootCause: string | null; suggestion: string; amount: number; receivedOn: string; /** The remittance date that last days count from, when it is not the day received. */ noticeOn?: string | null; deadlineDays: number | null }): Promise<RecordRow> {
  const existing = await rows(ctx, 'work_item', `t.claim_id = $2 and t.type = $3 and coalesce(t.service_line_id::text, '') = $4 and t.status not in ('resolved', 'written_off')`, [input.claim.id, input.type, input.lineId ?? ''], 'limit 1');
  const about = input.lineId ? await rows(ctx, 'service_line', 't.id = $2', [input.lineId]) : await loadClaimLines(ctx, input.claim); const each = (key: string) => [...new Set(about.map((l) => l[key]).filter(Boolean).map(String))];
  const data: Row = {
    staff_ids: each('rendering_user_id'), program_ids: each('program_id'),
    payer_reason_codes: input.codes.slice(0, 250) || null, payer_reason_text: input.text.slice(0, 250) || null, root_cause: await safePick(ctx, 'denial_root_cause', input.rootCause, 'other'), suggestion: input.suggestion,
    amount: input.amount, received_on: input.receivedOn, notice_on: input.noticeOn ?? null, deadline: input.deadlineDays ? addDays(input.noticeOn ?? input.receivedOn, input.deadlineDays) : null, remittance_line_id: input.remittanceLineId, submission_id: input.submissionId ?? null,
  };
  // The agency's own playbook for this payer and reason code comes before the built-in advice (BILL-204). It only advises; it changes no claim.
  const advice = await playbookFor(ctx, (input.claim.payer_id as string | null) ?? null, input.codes);
  if (advice.length) {
    data.suggestion = advice.map((a) => `${a.code}: ${a.action}`).join('\n').slice(0, 2000);
    const category = advice.find((a) => a.category)?.category;
    if (category) data.root_cause = await safePick(ctx, 'denial_root_cause', category, 'other');
  }
  // The date to act by is the nearest last day among the ways forward the contract gives a rule for. An underpayment was billed right, so its day is the dispute's.
  if (['denial', 'underpayment'].includes(input.type)) {
    const open = (await ways(ctx, { id: existing[0]?.id ?? '00000000-0000-0000-0000-000000000000', claim_id: input.claim.id, service_line_id: input.lineId, received_on: input.receivedOn, notice_on: input.noticeOn ?? null }, [])).ways.filter((w) => w.deadline && (input.type === 'denial' || w.key !== 'correct')).sort((a, b) => a.deadline!.localeCompare(b.deadline!));
    if (open[0]) { data.deadline = open[0].deadline; data.deadline_basis = `${open[0].label}: ${open[0].basis}`; }
  }
  if (existing[0]) return update(ctx, 'work_item', existing[0].id, data);
  // Every follow-up item has an owner: the agency's chosen follow-up owner, else the claim's preparer, else the first billing specialist (BILL-199).
  const owner = billingSettings(ctx).followUpOwnerId ?? (input.claim.prepared_by as string | null) ?? (await holdersOf(ctx.agency.id, 'billing_specialist'))[0]?.user_id ?? null;
  return create(ctx, 'work_item', { type: input.type, status: 'open', priority: input.amount >= 500 ? 'high' : 'normal', claim_id: input.claim.id, service_line_id: input.lineId, member_id: input.claim.member_id, payer_id: input.claim.payer_id, ...data, assignee_id: owner, owner_id: null });
}
export { openWorkItem };

function summary(adjustments: Adjustment[]): string {
  return adjustments.map((a) => `${a.group}-${a.reason} ${round2(a.amount).toFixed(2)}`).join('; ').slice(0, 250);
}

// ---------- Differences ----------

export type DifferenceKind = 'pending' | 'underpayment' | 'posting_error';
/** What the payer's figures leave open: billed, less the payment, less every adjustment. Nothing for a line taken back or one the payer gave no figures for. */
export function differenceOf(v: { billed: number; paid: number; adjustments: Adjustment[]; reversal?: boolean; denied?: boolean }): number {
  if (v.reversal || (v.paid === 0 && !v.adjustments.length) || (v.denied && !v.adjustments.length)) return 0;
  return round2(v.billed - v.paid - v.adjustments.reduce((s, a) => s + Number(a.amount), 0));
}
/** A line whose figures don't add up waits until a person says what the difference is, and one with a posting error until it is corrected (BILL-167). */
export const heldBy = (l: Row): 'unclassified' | 'posting_error' | null => (Math.abs(n(l.difference)) < 0.005 ? null : !l.difference_kind ? 'unclassified' : l.difference_kind === 'posting_error' ? 'posting_error' : null);

// ---------- Posting ----------

/** Whether a payer's remittances post by themselves: the payer's own setting, else the agency's. */
export function postsByItself(ctx: Ctx, payerId: unknown): boolean { const s = billingSettings(ctx); return s.autoPostPayers[String(payerId ?? '')] ?? s.autoPost; }

/** What posting a line would write to the ledger. Posting and the proposal on the page read the same answer. */
async function planFor(ctx: Ctx, remit: Row, lineRow: Row, postedOn: string): Promise<{ plan: PostingPlan; line: RecordRow; claim: RecordRow }> {
  const settings = billingSettings(ctx);
  const line = await get(ctx, 'service_line', lineRow.service_line_id);
  const claim = await get(ctx, 'claim', lineRow.claim_id);
  const adjustments = (lineRow.adjustments ?? []) as Adjustment[];
  // Reason codes read with the wording of the code table in force on the day the payer paid.
  await primeCodeSets(ctx.agency.id);
  const paidOn = String(remit.payment_date ?? postedOn).slice(0, 10);
  const meaning = (reason: string) => codeMeaning(ctx.agency.id, 'carc', reason, paidOn)?.description ?? carcText(reason);
  const plan = planLine(
    { claimStatus: lineRow.is_reversal ? '22' : String(lineRow.claim_status_code ?? '1'), billed: n(lineRow.billed), paid: n(lineRow.paid), adjustments, remarks: String(lineRow.remark_codes ?? '').split(/[\s,]+/).filter(Boolean) },
    { charge: n(line.charge), expected: claim.primary_claim_id ? null : line.expected === null ? null : n(line.expected), encounterOnly: Boolean(line.encounter_only) },
    { ...settings, meaning, action: await postingActions(ctx, remit.payer_id) },
  );
  // The payer paid part and the biller calls the rest an underpayment: it goes to follow-up like one the contract rate shows.
  if (lineRow.difference_kind === 'underpayment' && n(lineRow.difference) > 0 && !plan.workItem) {
    plan.result = 'underpaid';
    plan.workItem = { type: 'underpayment', amount: n(lineRow.difference), codes: adjustments.map((a) => `${a.group}-${a.reason}`).join(', '), text: `The payer left $${n(lineRow.difference).toFixed(2)} unexplained.`, rootCause: 'payer_error', suggestion: 'The payment and its adjustments don’t add up to the charge. Ask the payer for the missing amount or its reason.' };
  }
  return { plan, line, claim };
}

/** What each line that waits would do when it is posted. Nothing is written. */
export async function proposals(ctx: Ctx, remit: Row, lines: Row[]): Promise<Record<string, { result: string; entries: Array<{ type: string; amount: number; code: string | null }>; opens: string | null; amount: number | null; held: string | null }>> {
  const out: Awaited<ReturnType<typeof proposals>> = {}; const on = today(ctx);
  for (const l of lines.filter((x) => !x.posted && x.claim_id && x.service_line_id).slice(0, 500)) {
    const { plan } = await planFor(ctx, remit, l, on);
    out[String(l.id)] = { result: plan.result, entries: plan.entries.map((e) => ({ type: e.type, amount: e.amount, code: e.group && e.reason ? `${e.group}-${e.reason}` : null })), opens: plan.workItem?.type ?? null, amount: plan.workItem?.amount ?? null, held: heldBy(l) };
  }
  return out;
}

/** Posts one remittance line to the ledger. Does nothing if it is already posted. */
async function postLine(ctx: Ctx, remit: Row, lineRow: Row, postedOn: string): Promise<PostingPlan | null> {
  if (lineRow.posted) return null;
  if (!lineRow.claim_id || !lineRow.service_line_id) throw badRequest('This remittance line is not matched to a claim and charge yet.');
  const { plan, line, claim } = await planFor(ctx, remit, lineRow, postedOn);
  for (const e of plan.entries) {
    await postEntry(ctx, { type: e.type, amount: e.amount, posted_on: postedOn, claim_id: claim.id, service_line_id: line.id, member_id: claim.member_id, payer_id: remit.payer_id, remittance_id: remit.id, remittance_line_id: lineRow.id, group_code: e.group, reason_code: e.reason, reason_text: e.text?.slice(0, 250) ?? null, reference: remit.payment_reference ?? null, notes: lineRow.comment ?? null });
  }
  if (n(lineRow.interest)) await postEntry(ctx, { type: 'interest', amount: n(lineRow.interest), posted_on: postedOn, claim_id: claim.id, member_id: claim.member_id, payer_id: remit.payer_id, remittance_id: remit.id, remittance_line_id: lineRow.id, reference: remit.payment_reference ?? null });
  await update(ctx, 'remittance_line', lineRow.id, { posted: true, posted_at: now().toISOString(), posted_by: ctx.user.id, result: plan.result, is_denial: plan.isDenial, expected: line.expected ?? null, patient_responsibility: plan.patientResponsibility });
  const after = await recomputeLine(ctx, line.id, plan.result);
  if (n(lineRow.allowed)) await update(ctx, 'service_line', line.id, { allowed: n(lineRow.allowed) });
  if (['paid', 'overpaid', 'zero_pay_encounter', 'patient_responsibility'].includes(plan.result) && n(after.balance) <= 0.005) {
    await settleFollowUp(ctx, claim, line.id, claim.frequency === '7' ? `Paid on corrected claim ${claim.number}` : `Paid on claim ${claim.number}`);
  }

  if (plan.workItem) {
    const contract = await find(ctx, 'payer_contract', claim.contract_id);
    await openWorkItem(ctx, {
      type: plan.workItem.type, claim, lineId: line.id, remittanceLineId: lineRow.id, codes: [plan.workItem.codes, String(lineRow.remark_codes ?? '')].filter(Boolean).join(' | '), text: plan.workItem.text,
      rootCause: plan.workItem.rootCause, suggestion: plan.workItem.suggestion, amount: plan.workItem.amount, receivedOn: isoDate(remit.received_on) ?? postedOn, noticeOn: remittanceDay(remit), deadlineDays: n(contract?.dispute_days) || null,
    });
  }
  if (plan.result === 'reversed') {
    // Money the payer took back counts against the open overpayments on the claim.
    await takeBack(ctx, claim.id, Math.abs(n(lineRow.paid)), postedOn, remit.id);
  }
  return plan;
}

/** A claim on a remittance is done when every line of it is posted (BILL-175). */
const CLAIMS_OF_REMITTANCE = `select (count(*) filter (where x.open = 0))::int as done, (count(*) filter (where x.open > 0))::int as waiting from (select l.remittance_id, count(*) filter (where not coalesce(l.posted, false)) as open from o_remittance_line l`;
registerDdl(`update o_remittance r set claims_done = c.done, claims_waiting = c.waiting from (select x.remittance_id, (count(*) filter (where x.open = 0))::int as done, (count(*) filter (where x.open > 0))::int as waiting from (select l.remittance_id, count(*) filter (where not coalesce(l.posted, false)) as open from o_remittance_line l where l.deleted_at is null group by l.remittance_id, coalesce(l.claim_id::text, l.claim_number_on_file, l.payer_claim_number, l.id::text)) x group by x.remittance_id) c where c.remittance_id = r.id and r.claims_waiting is null`);

registerDdl(`update o_remittance set to_post = (coalesce(claims_waiting, 0) > 0 or abs(coalesce(unposted, 0)) > 0.004) where to_post is null`,
  // A deposit that equals the payment is no variance only because lines are still open.
  `update o_remittance set status = case when coalesce(posted, 0) = 0 then 'new' else 'posting' end where status = 'variance' and deposit_amount is not null and abs(deposit_amount - total_paid) < 0.005`);

export async function refreshRemittance(ctx: Ctx, remittanceId: string): Promise<RecordRow> {
  const remit = await get(ctx, 'remittance', remittanceId);
  const sums = await query<{ posted: number; total: number; open: number }>(
    `select coalesce(sum(paid) filter (where posted and not coalesce(reversed, false)), 0)::float as posted, coalesce(sum(paid), 0)::float as total, count(*) filter (where not posted)::int as open from o_remittance_line where agency_id = $1 and deleted_at is null and remittance_id = $2`,
    [ctx.agency.id, remittanceId],
  );
  // Money set aside as an unapplied credit is accounted for too.
  const [held] = await query<{ total: number }>(`select coalesce(sum(amount), 0)::float as total from payer_credit where agency_id = $1 and remittance_id = $2`, [ctx.agency.id, remittanceId]);
  const posted = round2(sums[0]!.posted + (held?.total ?? 0));
  const unposted = round2(n(remit.total_paid) + n(remit.provider_adjustment_total) - posted);
  // Nothing left to post and no deposit yet: posted, waiting for the bank deposit.
  let status: string = posted === 0 && sums[0]!.open > 0 ? 'new' : Math.abs(unposted) < 0.005 && sums[0]!.open === 0 ? 'posted' : 'posting';
  if (remit.deposit_amount !== null && remit.deposit_amount !== undefined) { if (Math.abs(n(remit.deposit_amount) - n(remit.total_paid)) >= 0.005) status = 'variance'; else if (status === 'posted') status = 'reconciled'; }
  const [claims] = await query<{ done: number; waiting: number }>(`${CLAIMS_OF_REMITTANCE} where l.agency_id = $1 and l.remittance_id = $2 and l.deleted_at is null group by l.remittance_id, coalesce(l.claim_id::text, l.claim_number_on_file, l.payer_claim_number, l.id::text)) x`, [ctx.agency.id, remittanceId]);
  return update(ctx, 'remittance', remittanceId, { posted, unposted, status, claims_done: claims?.done ?? 0, claims_waiting: claims?.waiting ?? 0, to_post: (claims?.waiting ?? 0) > 0 || Math.abs(unposted) > 0.004 });
}

async function afterClaimPosted(ctx: Ctx, claimId: string, remit: Row, payerClaimNumber: string | null): Promise<void> {
  const claim = await get(ctx, 'claim', claimId);
  const patch: Row = {};
  if (['submitted', 'accepted', 'approved', 'rejected'].includes(String(claim.status))) patch.status = 'adjudicated';
  if (!claim.adjudicated_at) patch.adjudicated_at = now().toISOString();
  if (payerClaimNumber && !claim.payer_claim_number) patch.payer_claim_number = payerClaimNumber;
  // The payment date is the day money came. A denial has a remittance, but no payment.
  if ((await rows(ctx, 'remittance_line', `t.claim_id = $2 and t.remittance_id = $3 and t.posted and t.paid > 0`, [claimId, remit.id], 'limit 1')).length) patch.paid_on = isoDate(remit.payment_date);
  await update(ctx, 'claim', claimId, patch);
  const saved = await recomputeClaim(ctx, claimId);
  // Claim status 19, 20 or 21 on the remittance: the payer forwarded the claim to the next payer. Wait for that payer's remittance.
  const forwarded = await rows(ctx, 'remittance_line', `t.claim_id = $2 and t.remittance_id = $3 and t.claim_status_code in ('19', '20', '21')`, [claimId, remit.id], 'limit 1');
  if (forwarded[0]) { await update(ctx, 'claim', claimId, { crossover_forwarded_on: remittanceDay(remit) ?? today(ctx), crossover_note: 'Forwarded to the next payer by the first payer. Waiting for that payer’s remittance.' }); return; }
  if (billingSettings(ctx).autoSecondary && n(saved.balance) > 0.005) {
    try { await createSecondaryClaim(ctx, claimId); } catch (error) { console.error('Billing: could not build the claim to the next payer', error); }
  }
}

/** Posts every matched, unposted line of a remittance. */
export async function postRemittance(ctx: Ctx, remittanceId: string, options: { postingDate?: string; lineIds?: string[] } = {}): Promise<{ remittance: RecordRow; posted: number; unmatched: number; /** Lines whose figures don't add up: nobody said what the difference is, or it is a posting error. */ held: number; denials: number; underpayments: number }> {
  const remit = await get(ctx, 'remittance', remittanceId);
  const postedOn = await assertPeriodOpen(ctx, options.postingDate ?? today(ctx));
  const lines = await rows(ctx, 'remittance_line', 't.remittance_id = $2 and not coalesce(t.posted, false)', [remittanceId], 'order by coalesce(t.is_reversal, false) desc, t.created_at asc');
  let posted = 0; let unmatched = 0; let held = 0; let denials = 0; let underpayments = 0;
  const claims = new Map<string, string | null>();
  for (const l of lines) {
    if (options.lineIds && !options.lineIds.includes(l.id)) continue;
    if (!l.claim_id || !l.service_line_id) { unmatched++; continue; }
    if (heldBy(l)) { held++; continue; }
    const plan = await postLine(ctx, remit, l, postedOn);
    if (!plan) continue;
    posted++;
    if (plan.isDenial) denials++;
    if (plan.result === 'underpaid') underpayments++;
    claims.set(l.claim_id, l.payer_claim_number ?? claims.get(l.claim_id) ?? null);
  }
  for (const [claimId, payerNumber] of claims) await afterClaimPosted(ctx, claimId, remit, payerNumber);
  const saved = await refreshRemittance(ctx, remittanceId);
  await logBilling(ctx, `Posted ${posted} remittance ${posted === 1 ? 'line' : 'lines'} from ${remit.number}`, 'remittance', remittanceId);
  return { remittance: saved, posted, unmatched, held, denials, underpayments };
}

/** Undoes a posted remittance line with opposite ledger entries. The original entries stay in the ledger, and the line waits again: to be corrected, moved to its right charge, posted, or held as unapplied money. */
export async function reverseRemittanceLine(ctx: Ctx, remittanceLineId: string, reason: string): Promise<RecordRow> {
  const lineRow = await get(ctx, 'remittance_line', remittanceLineId);
  if (!lineRow.posted || lineRow.reversed) throw badRequest('Only a posted line that has not been reversed can be reversed.');
  const postedOn = today(ctx);
  await assertPeriodOpen(ctx, postedOn);
  const entries = await rows(ctx, 'billing_transaction', `t.remittance_line_id = $2 and t.status = 'posted' and t.reverses_id is null and not exists (select 1 from o_billing_transaction b where b.reverses_id = t.id and b.deleted_at is null)`, [remittanceLineId]);
  for (const e of entries) {
    await postEntry(ctx, { type: e.type, amount: round2(-n(e.amount)), posted_on: postedOn, claim_id: e.claim_id, service_line_id: e.service_line_id, member_id: e.member_id, payer_id: e.payer_id, remittance_id: e.remittance_id, remittance_line_id: e.remittance_line_id, group_code: e.group_code, reason_code: e.reason_code, reason_text: `Reversal: ${reason}`.slice(0, 250), reverses_id: e.id });
  }
  const saved = await update(ctx, 'remittance_line', remittanceLineId, { posted: false, posted_at: null, posted_by: null, result: null, is_denial: null, reversed: false, match_note: `Posting reversed: ${reason}`.slice(0, 250) }, reason);
  // What this posting opened for follow-up rests on nothing now.
  for (const w of await rows(ctx, 'work_item', `t.remittance_line_id = $2 and t.status in ('open', 'working') and t.type in ('denial', 'underpayment')`, [remittanceLineId])) await update(ctx, 'work_item', w.id, { status: 'resolved', outcome_code: 'withdrawn', outcome: 'The posting was reversed', resolved_at: now().toISOString(), deadline: null, follow_up_on: null }, reason);
  if (lineRow.service_line_id) await recomputeLine(ctx, String(lineRow.service_line_id), null);
  if (lineRow.claim_id) await recomputeClaim(ctx, String(lineRow.claim_id));
  await refreshRemittance(ctx, String(lineRow.remittance_id));
  return saved;
}

/** A claim that never left has no payer to answer it: no payment is recorded on it until its submission is. */
const neverSent = (claim: Row) => !claim.submitted_at && ['draft', 'approved'].includes(String(claim.status));
const notSent = (claim: Row) => `Claim ${claim.number} is not recorded as sent. Record its submission first.`;

export async function matchRemittanceLine(ctx: Ctx, remittanceLineId: string, claimId: string, serviceLineId: string): Promise<RecordRow> {
  const lineRow = await get(ctx, 'remittance_line', remittanceLineId);
  if (lineRow.posted) throw badRequest('This line is already posted.');
  const claim = await get(ctx, 'claim', claimId);
  if (neverSent(claim)) throw badRequest(notSent(claim));
  const lines = await linesAsSent(ctx, claim);
  if (!lines.some((l) => l.id === serviceLineId)) throw badRequest('That charge is not on that claim.');
  return update(ctx, 'remittance_line', remittanceLineId, { claim_id: claimId, service_line_id: serviceLineId, member_id: claim.member_id, match_note: `Matched by ${ctx.user.name}` });
}

export async function recordDeposit(ctx: Ctx, remittanceId: string, input: { date: string; amount: number; reference?: string | null }): Promise<RecordRow> {
  await update(ctx, 'remittance', remittanceId, { deposit_date: input.date, deposit_amount: input.amount, deposit_reference: input.reference ?? null });
  return refreshRemittance(ctx, remittanceId);
}

// ---------- Recording a remittance ----------

export interface ManualRemittance {
  payerId: string; paymentDate: string; paymentReference?: string | null; paymentMethod?: string | null; totalPaid: number; notes?: string | null; post?: boolean;
  lines: Array<{ claimId: string; serviceLineId?: string | null; paid: number; allowed?: number | null; adjustments?: Adjustment[]; remarkCodes?: string[]; payerClaimNumber?: string | null; denied?: boolean; reversal?: boolean; /** What an open difference is. Asked for when the figures don't add up. */ difference?: DifferenceKind | null; comment?: string | null }>;
}

/** A difference that a person must name before the figures are kept. Null when nothing is wrong. */
export function differenceProblem(difference: number, kind: DifferenceKind | null | undefined): string | null {
  if (Math.abs(difference) < 0.005) return null;
  const words = difference > 0 ? `$${difference.toFixed(2)} of the charge is not explained by the payment and its adjustments.` : `The payment and its adjustments are $${Math.abs(difference).toFixed(2)} more than the charge.`;
  if (!kind) return `${words} Explain the difference.`;
  return difference < 0 && kind === 'underpayment' ? `${words} That is not an underpayment.` : null;
}
/** What the payer had to explain: the charge, or for a claim to the next payer what the payers before it left open. */
const toExplain = (claim: Row, line: Row, v: Omit<Parameters<typeof differenceOf>[0], 'billed'>): number => {
  const whole = differenceOf({ ...v, billed: n(line.charge) });
  return whole !== 0 && claim.primary_claim_id ? differenceOf({ ...v, billed: n(line.balance) }) : whole;
};
const tidy = (list: Adjustment[]) => list.map((a) => ({ group: String(a.group).toUpperCase(), reason: String(a.reason).toUpperCase(), amount: Number(a.amount) }));

/** A payment entered by hand waits for its corrections: the lines marked as posting errors, in words. */
async function refreshIssues(ctx: Ctx, remittanceId: string): Promise<void> {
  const wrong = (await rows(ctx, 'remittance_line', `t.remittance_id = $2 and not coalesce(t.posted, false) and t.difference_kind = 'posting_error' and abs(coalesce(t.difference, 0)) > 0.004`, [remittanceId], 'order by t.created_at'));
  await update(ctx, 'remittance', remittanceId, { balanced: !wrong.length, issues: wrong.map((l) => `${l.claim_number_on_file} ${l.service_code ?? ''} on ${usDay(String(isoDate(l.service_date)))}: $${Math.abs(n(l.difference)).toFixed(2)} ${n(l.difference) > 0 ? 'is not explained' : 'too much'}. Correct the line.`) });
}

/** A remittance typed in from a paper or portal explanation of payment, or read from a payer's roster. */
export async function createManualRemittance(ctx: Ctx, input: ManualRemittance, more: { source?: 'manual' | 'roster'; fields?: Row; unmatched?: Row[] } = {}) {
  // Every line is checked before anything is saved, so a refused one leaves nothing behind.
  const ready: Row[] = [];
  for (const [i, entry] of input.lines.entries()) {
    const claim = await get(ctx, 'claim', entry.claimId);
    if (neverSent(claim)) throw fieldError(`lines.${i}.claimId`, notSent(claim));
    const claimLines = await linesAsSent(ctx, claim);
    const adjustments = tidy(entry.adjustments ?? []);
    const targets = entry.serviceLineId ? claimLines.filter((l) => l.id === entry.serviceLineId) : claimLines;
    if (!targets.length) throw badRequest(`Line ${i + 1}: that charge is not on claim ${claim.number}.`);
    // One amount for a whole claim is split across its charges by their size.
    const weights = targets.map((l) => n(l.charge));
    const paidShares = allocate(entry.paid, weights);
    const adjustmentShares = adjustments.map((a) => allocate(a.amount, weights));
    for (const [t, line] of targets.entries()) {
      const mine = adjustments.map((a, k) => ({ ...a, amount: adjustmentShares[k]![t]! })).filter((a) => a.amount !== 0);
      const difference = toExplain(claim, line, { paid: paidShares[t]!, adjustments: mine, reversal: entry.reversal, denied: entry.denied });
      const problem = differenceProblem(difference, entry.difference); if (problem) throw fieldError(`lines.${i}.difference`, `${claim.number}, charge ${line.number}: ${problem}`);
      ready.push({
        claim_id: claim.id, service_line_id: line.id, member_id: claim.member_id, payer_claim_number: entry.payerClaimNumber ?? claim.payer_claim_number ?? null, claim_status_code: entry.denied ? '4' : entry.reversal ? '22' : '1',
        service_date: line.service_date, service_code: lineCode(line), modifiers: modifiersOf(line).join(' '), billed: n(line.charge), allowed: entry.allowed ?? null, paid: paidShares[t], adjustments: mine, adjustment_summary: summary(mine),
        remark_codes: (entry.remarkCodes ?? []).join(' ') || null, posted: false, is_reversal: Boolean(entry.reversal), claim_number_on_file: claim.number, difference: difference || null, difference_kind: difference ? entry.difference : null, comment: entry.comment || null,
      });
    }
  }
  const remit = await create(ctx, 'remittance', { payer_id: input.payerId, source: more.source ?? 'manual', status: 'new', payment_date: input.paymentDate, received_on: today(ctx), payment_reference: input.paymentReference ?? null, payment_method: await safePick(ctx, 'payment_method', input.paymentMethod ?? null), total_paid: input.totalPaid, notes: input.notes ?? null, posted: 0, unposted: input.totalPaid, balanced: true, provider_adjustment_total: 0, ...more.fields });
  for (const l of [...ready, ...(more.unmatched ?? [])]) await create(ctx, 'remittance_line', { ...l, remittance_id: remit.id });
  await refreshIssues(ctx, remit.id);
  const result = input.post === false ? null : await postRemittance(ctx, remit.id);
  const saved = result?.remittance ?? (await refreshRemittance(ctx, remit.id));
  return { remittance: saved, problems: (saved.issues ?? []) as string[], posting: result };
}

export interface LineEdit { paid?: number; allowed?: number | null; adjustments?: Adjustment[]; remarkCodes?: string[]; difference?: DifferenceKind | null; comment?: string | null }
/** Says what a difference is, adds a comment, or corrects a line entered by hand while it is not posted. The payer's own file is never changed. */
export async function editRemittanceLine(ctx: Ctx, lineId: string, i: LineEdit): Promise<RecordRow> {
  const l = await get(ctx, 'remittance_line', lineId); const remit = await get(ctx, 'remittance', String(l.remittance_id));
  const figures = i.paid !== undefined || i.allowed !== undefined || i.adjustments !== undefined || i.remarkCodes !== undefined;
  if (l.posted && (figures || i.difference !== undefined)) throw badRequest('This line is posted. Reverse it first.');
  if (figures && remit.source === '835') throw badRequest('This line came from the payer’s file, so its amounts can\'t be changed.');
  const patch: Row = {}; if (i.comment !== undefined) patch.comment = i.comment || null;
  if (figures || i.difference !== undefined) {
    const adjustments = i.adjustments ? tidy(i.adjustments) : ((l.adjustments ?? []) as Adjustment[]); const paid = i.paid ?? n(l.paid);
    let difference = n(l.difference);
    if (figures) {
      const v = { paid, adjustments, reversal: Boolean(l.is_reversal), denied: l.claim_status_code === '4' };
      difference = l.claim_id && l.service_line_id ? toExplain(await get(ctx, 'claim', String(l.claim_id)), await get(ctx, 'service_line', String(l.service_line_id)), v) : differenceOf({ ...v, billed: n(l.billed) });
      Object.assign(patch, { paid, adjustments, adjustment_summary: summary(adjustments), ...(i.allowed !== undefined ? { allowed: i.allowed } : {}), ...(i.remarkCodes ? { remark_codes: i.remarkCodes.join(' ') || null } : {}) });
    }
    const kind = (i.difference === undefined ? l.difference_kind : i.difference) as DifferenceKind | null;
    const problem = differenceProblem(difference, kind); if (problem) throw fieldError('difference', problem);
    Object.assign(patch, { difference: difference || null, difference_kind: difference ? kind : null });
  }
  const saved = await update(ctx, 'remittance_line', lineId, patch);
  if (remit.source !== '835') await refreshIssues(ctx, remit.id);
  await refreshRemittance(ctx, remit.id);
  return saved;
}

async function findPayer(ctx: Ctx, remit: Remit835, fallback?: string | null): Promise<Row | null> {
  if (fallback) return find(ctx, 'payer', fallback);
  const ids = [remit.payer.id, remit.payer.ein].filter(Boolean);
  const byId = ids.length ? await rows(ctx, 'payer', 't.payer_id = any($2::text[]) or t.edi_receiver_id = any($2::text[])', [ids], 'limit 1') : [];
  if (byId[0]) return byId[0];
  // A Medicare contractor pays under its own ID.
  const [mac] = ids.length ? await rows(ctx, 'medicare_mac', 't.payer_identifier = any($2::text[]) or t.receiver_id = any($2::text[])', [ids], 'limit 1') : []; if (mac) return find(ctx, 'payer', mac.payer_id as string);
  const byName = remit.payer.name ? await rows(ctx, 'payer', 'lower(t.name) = lower($2) or lower(t.short_name) = lower($2)', [remit.payer.name], 'limit 1') : [];
  return byName[0] ?? null;
}

/** Every claim in a correction chain: this claim and the claims it replaced. */
async function claimChain(ctx: Ctx, claim: Row): Promise<string[]> {
  const ids = [String(claim.id)];
  let next = claim.original_claim_id as string | null;
  for (let i = 0; next && i < 10 && !ids.includes(next); i++) {
    ids.push(next);
    next = ((await rows(ctx, 'claim', 't.id = $2', [next], 'limit 1'))[0]?.original_claim_id as string | null) ?? null;
  }
  return ids;
}

/**
 * Closes the follow-up that a payment answers: when a charge is paid in full, open rejections, denials,
 * underpayments and no-response items on that charge, on its claim or on the claims it corrected are resolved.
 */
export async function settleFollowUp(ctx: Ctx, claim: Row, lineId: string | null, outcome: string, types = ['rejection', 'denial', 'underpayment', 'no_response']): Promise<number> {
  const chain = await claimChain(ctx, claim);
  const open = await rows(ctx, 'work_item', `t.status not in ('resolved', 'written_off') and t.type = any($2::text[]) and (t.claim_id = any($3::uuid[])) and ($4::uuid is null or t.service_line_id is null or t.service_line_id = $4)`, [types, chain, lineId]);
  for (const item of open) {
    // Closed by the ledger itself: the payer accepted, answered or paid. For a denial the root cause starts from the reason code's category; a person can correct it.
    const code = item.type === 'rejection' ? 'accepted' : item.type === 'no_response' ? 'answered' : 'paid';
    await update(ctx, 'work_item', item.id, { status: 'resolved', outcome_code: code, close_cause: ['denial', 'underpayment'].includes(String(item.type)) ? causeFromCategory(item.root_cause) : null, outcome: outcome.slice(0, 250), resolved_at: now().toISOString(), deadline: null, follow_up_on: null, recovered: item.type === 'rejection' ? item.recovered ?? null : n(item.amount) || null }, outcome);
  }
  return open.length;
}

async function matchClaim(ctx: Ctx, c: RemitClaim): Promise<Row | null> {
  const byNumber = c.patientControlNumber ? await rows(ctx, 'claim', 't.number = $2', [c.patientControlNumber], 'limit 1') : [];
  if (byNumber[0]) return byNumber[0];
  const byPayerNumber = c.payerClaimNumber ? await rows(ctx, 'claim', `t.payer_claim_number = $2 and t.status not in ('voided')`, [c.payerClaimNumber], 'order by t.created_at desc limit 1') : [];
  return byPayerNumber[0] ?? null;
}

/** Stores an 835 as a remittance with its lines matched to claims and charges, then posts it if the file adds up. */
export async function importRemit(ctx: Ctx, remit: Remit835, rawText: string, options: { payerId?: string | null; post?: boolean } = {}) {
  const payer = (await findPayer(ctx, remit, options.payerId)) ?? null;
  const matched: Array<{ source: RemitClaim; claim: Row | null }> = [];
  for (const c of remit.claims) matched.push({ source: c, claim: await matchClaim(ctx, c) });
  const payerId = payer?.id ?? matched.find((m) => m.claim)?.claim?.payer_id ?? null;
  if (!payerId) throw badRequest(`The payer on this file (${remit.payer.name || 'no name'}) does not match a payer on record, and none of its claims were found. Choose the payer and import again.`);
  if (remit.payment.trace) {
    const same = await rows(ctx, 'remittance', `t.payer_id = $2 and t.payment_reference = $3 and t.source = '835'`, [payerId, remit.payment.trace], 'limit 1');
    if (same[0]) throw conflict(`This payment (${remit.payment.trace}) was already imported as ${same[0].number}.`);
  }
  const method = remit.payment.method === 'ACH' ? 'electronic_funds_transfer' : remit.payment.method === 'CHK' ? 'check' : remit.payment.method === 'NON' ? null : 'other';
  const interest = round2(remit.claims.reduce((s, c) => s + c.interest, 0));
  const record = await create(ctx, 'remittance', {
    payer_id: payerId, source: '835', status: 'new', payment_date: remit.payment.date ?? remit.productionDate ?? today(ctx), issued_on: remit.productionDate, received_on: today(ctx), payment_reference: remit.payment.trace || null, payment_method: await safePick(ctx, 'payment_method', method, 'other'),
    total_paid: remit.payment.amount, posted: 0, unposted: remit.payment.amount, raw_835: rawText, file_sha256: sha256(rawText), claims_paid: remit.totals.claimsPaid, provider_adjustment_total: remit.totals.providerAdjustments, interest,
    provider_adjustments: remit.providerAdjustments.map((a) => ({ ...a, meaning: PLB_REASON[a.reason] ?? a.reason })), balanced: remit.balanced, issues: remit.issues, payer_name_on_file: remit.payer.name || null, payee_npi: remit.payee.npi || null,
  });

  let unmatched = 0; let waiting = 0;
  for (const { source: c, claim } of matched) {
    const isReversal = c.status === '22';
    const claimLines = claim ? await linesAsSent(ctx, claim) : [];
    const patientName = [c.patient.lastName, c.patient.firstName].filter(Boolean).join(', ') || null;
    const base: Row = {
      remittance_id: record.id, claim_id: claim?.id ?? null, member_id: claim?.member_id ?? null, payer_claim_number: c.payerClaimNumber || null, claim_status_code: c.status, is_reversal: isReversal, claim_number_on_file: c.patientControlNumber || null, patient_name: patientName, posted: false,
    };
    // Services the payer listed, or one entry per charge when it gave only a claim total.
    const used = new Set<string>();
    // What each line leaves unexplained is read before the claim's own adjustments are placed on the first one: they explain the claim, not that line.
    const open = (x: { charge: number; paid: number; adjustments: Adjustment[] }) => differenceOf({ billed: x.charge, paid: x.paid, adjustments: x.adjustments, reversal: isReversal, denied: c.status === '4' });
    let services = c.services.map((x) => ({ ...x, difference: open(x) }));
    let note: string | null = null;
    if (!services.length && claimLines.length) {
      const weights = claimLines.map((l) => n(l.charge));
      const paid = allocate(c.paid, weights);
      const shares = c.adjustments.map((a) => allocate(a.amount, weights));
      services = claimLines.map((l, i) => ({ code: String(lineCode(l) ?? ''), modifiers: modifiersOf(l), charge: n(l.charge), paid: paid[i]!, unitsPaid: null, unitsBilled: null, serviceDate: String(l.service_date), serviceDateTo: null, adjustments: c.adjustments.map((a, k) => ({ ...a, amount: shares[k]![i]! })).filter((a) => a.amount !== 0), lineControl: String(l.number), allowed: null, remarks: [...c.remarks], difference: 0 })).map((x) => ({ ...x, difference: open(x) }));
      note = claimLines.length > 1 ? 'The payer gave one amount for the whole claim, so it was split across charges in proportion to their amounts.' : null;
    } else if (services.length && c.adjustments.length) {
      services[0]!.adjustments = [...services[0]!.adjustments, ...c.adjustments];
      note = 'Claim-level adjustments were placed on the first line.';
    }
    if (!services.length) services = [{ code: '', modifiers: [], charge: c.charge, paid: c.paid, unitsPaid: null, unitsBilled: null, serviceDate: c.serviceFrom, serviceDateTo: null, adjustments: c.adjustments, lineControl: null, allowed: null, remarks: [...c.remarks], difference: open(c) }];
    for (const [i, s] of services.entries()) {
      const free = claimLines.filter((l) => !used.has(l.id));
      const sameMods = (l: Row) => modifiersOf(l).sort().join(',') === [...s.modifiers].sort().join(',');
      const line = (s.lineControl ? claimLines.find((l) => String(l.number) === s.lineControl) : null)
        ?? free.find((l) => lineCode(l) === s.code && String(l.service_date) === s.serviceDate && sameMods(l))
        ?? free.find((l) => lineCode(l) === s.code && String(l.service_date) === s.serviceDate)
        ?? (free.filter((l) => lineCode(l) === s.code).length === 1 ? free.find((l) => lineCode(l) === s.code)! : null)
        ?? (services.length === 1 && claimLines.length === 1 ? claimLines[0]! : null);
      if (line) used.add(line.id); else unmatched++;
      // A payer's file that names a claim we hold as never sent waits for a person: the charge is left open until the submission is recorded.
      const waits = claim && neverSent(claim); if (waits && line) waiting++;
      const why = waits ? `${notSent(claim)} Then match this line.` : !claim ? `No claim on record matches claim number ${c.patientControlNumber || '(none)'}${c.payerClaimNumber ? ` or payer claim number ${c.payerClaimNumber}` : ''}.` : !line ? `Claim ${claim.number} was found, but none of its charges match ${s.code} on ${s.serviceDate ?? 'this date'}.` : note;
      await create(ctx, 'remittance_line', {
        ...base, service_line_id: waits ? null : line?.id ?? null, service_date: s.serviceDate ?? c.serviceFrom, service_code: s.code || null, modifiers: s.modifiers.join(' ') || null, units_paid: s.unitsPaid, billed: s.charge, allowed: s.allowed, paid: s.paid,
        patient_responsibility: round2(s.adjustments.filter((a) => a.group === 'PR').reduce((sum, a) => sum + a.amount, 0)), adjustments: s.adjustments.map((a) => ({ ...a, meaning: carcText(a.reason) })), adjustment_summary: summary(s.adjustments),
        remark_codes: [...new Set([...s.remarks, ...c.remarks])].join(' ') || null, line_control: s.lineControl, interest: i === 0 ? c.interest || null : null, difference: s.difference || null, match_note: why?.slice(0, 250) ?? null,
      });
    }
  }

  // Provider-level adjustments: money added to or taken from the payment that belongs to no single claim line.
  const postedOn = today(ctx);
  for (const a of remit.providerAdjustments) {
    const meaning = PLB_REASON[a.reason] ?? `Adjustment ${a.reason}`;
    await postEntry(ctx, { type: a.reason === 'L6' ? 'interest' : a.reason === 'WO' ? 'recoupment' : 'provider_adjustment', amount: round2(-a.amount), posted_on: postedOn, payer_id: payerId, remittance_id: record.id, group_code: null, reason_code: a.reason.slice(0, 5), reason_text: `${meaning}${a.reference ? ` (reference ${a.reference})` : ''}`.slice(0, 250), reference: remit.payment.trace || null });
    if (a.reason === 'WO' && a.amount > 0) {
      const claim = a.reference ? (await rows(ctx, 'claim', 't.payer_claim_number = $2 or t.number = $2', [a.reference], 'limit 1'))[0] : null;
      if (!claim || !(await takeBack(ctx, claim.id, a.amount, postedOn, record.id))) await create(ctx, 'overpayment_case', { status: 'recouped', cause: await safePick(ctx, 'overpayment_cause', 'payer_reversal', 'other'), amount: a.amount, recouped: a.amount, claim_id: claim?.id ?? null, member_id: claim?.member_id ?? null, payer_id: payerId, remittance_id: record.id, identified_on: postedOn, returned_on: postedOn, return_method: 'Taken back by the payer', notes: `The payer withheld ${a.amount.toFixed(2)} from payment ${remit.payment.trace || ''} to recover an overpayment${a.reference ? ` (reference ${a.reference})` : ''}. Check that this is correct.` });
    }
  }

  const shouldPost = (options.post ?? postsByItself(ctx, payerId)) && remit.balanced;
  const posting = shouldPost ? await postRemittance(ctx, record.id) : null;
  const saved = posting?.remittance ?? (await refreshRemittance(ctx, record.id));
  return {
    remittance: saved, payment: remit.payment, claims: remit.claims.length, unmatched, posting, balanced: remit.balanced, issues: remit.issues,
    statusMeanings: Object.fromEntries([...new Set(remit.claims.map((c) => c.status))].map((s) => [s, CLP_STATUS[s] ?? s])),
    message: !remit.balanced ? 'The file totals don’t match, so nothing was posted. Review it and post manually.' : [unmatched ? `${unmatched} ${unmatched === 1 ? 'line' : 'lines'} could not be matched and ${unmatched === 1 ? 'is' : 'are'} waiting in the unmatched list.` : null, waiting ? `${waiting} ${waiting === 1 ? 'line waits because its claim is' : 'lines wait because their claims are'} not recorded as sent. Record the submission, then match ${waiting === 1 ? 'it' : 'them'}.` : null].filter(Boolean).join(' ') || 'Every line was matched.',
  };
}

// ---------- Write-offs ----------

export async function requestWriteOff(ctx: Ctx, input: { claimId?: string; serviceLineId?: string; /** An opening balance from the prior system. */ openingId?: string; amount?: number; reason: string; notes?: string | null }): Promise<RecordRow[]> {
  let lines: Row[] = [];
  let claimId = input.claimId ?? null;
  if (input.openingId) { const o = await get(ctx, 'billing_transaction', input.openingId); lines = [{ ...o, id: null, balance: await openingLeft(ctx, o) }]; }
  else if (input.serviceLineId) { const l = await get(ctx, 'service_line', input.serviceLineId); lines = [l]; claimId = (l.claim_id as string) ?? claimId; }
  else if (claimId) lines = (await loadClaimLines(ctx, await get(ctx, 'claim', claimId))).filter((l) => n(l.balance) > 0.005);
  if (!lines.length) throw badRequest('There is no balance to write off.');
  await needSecond(ctx, 'write_off');
  const balance = round2(lines.reduce((s, l) => s + n(l.balance), 0));
  const amount = input.amount ?? balance;
  if (!(amount > 0) || amount > balance + 0.005) throw badRequest(`The write-off must be more than zero and no more than the balance (${balance.toFixed(2)}).`);
  if (String(input.notes ?? '').trim().length < 5) throw badRequest('Enter the reason for writing off this balance. The approver sees it.');
  const shares = allocate(amount, lines.map((l) => n(l.balance)));
  const reason = await safePick(ctx, 'write_off_reason', input.reason, 'other');
  const out: RecordRow[] = [];
  for (const [i, l] of lines.entries()) {
    if (!shares[i]) continue;
    out.push(await create(ctx, 'billing_transaction', { type: 'write_off', status: 'pending_approval', amount: shares[i], posted_on: today(ctx), claim_id: claimId, service_line_id: l.id, opening_id: input.openingId ?? null, member_id: l.member_id, payer_id: l.payer_id, write_off_reason: reason, reason_text: fits(input.reason, 250, 'reason'), notes: input.notes ?? null, requested_by: ctx.user.id }));
  }
  return out;
}

/** What is still open of an opening balance, less what already waits for approval. */
async function openingLeft(ctx: Ctx, o: Row, but: string | null = null): Promise<number> {
  if (o.type !== 'opening_balance' || o.opening_id) throw badRequest('This is not an opening balance.');
  const [x] = await query<{ total: number }>(`select coalesce(sum(case when type = 'opening_balance' then amount else -amount end), 0)::float as total from o_billing_transaction where agency_id = $1 and opening_id = $2 and deleted_at is null and (status = 'posted' or status = 'pending_approval') and type in ('opening_balance', 'patient_payment', 'refund', 'write_off') and id::text is distinct from $3`, [ctx.agency.id, o.id, but]); return round2(n(o.amount) + (x?.total ?? 0));
}

/** A second person decides a write-off or a refund (BILL-275). Nothing changes on the balance until it is approved. */
export async function decideWriteOff(ctx: Ctx, transactionId: string, approve: boolean, note?: string | null): Promise<RecordRow> {
  const tx = await get(ctx, 'billing_transaction', transactionId);
  const what = tx.type === 'refund' ? 'refund' : 'write-off';
  if (!['write_off', 'refund'].includes(String(tx.type)) || tx.status !== 'pending_approval') throw badRequest(`This ${what} is not waiting for approval.`);
  if (twoPeopleRequired(ctx) && tx.requested_by === ctx.user.id) throw forbidden(`You asked for this ${what}, so someone else must approve it.`);
  // Above the agency's own limit, approving takes the right to approve large write-offs (BILL-218). Without a limit, one approver is enough for any amount.
  const limit = billingSettings(ctx).writeOffSeniorAbove;
  if (approve && tx.type === 'write_off' && limit !== null && Math.abs(n(tx.amount)) > limit && !ctx.can('billing.write_off_large')) throw forbidden(`Write-offs above ${limit.toFixed(2)} need someone who may approve large write-offs.`);
  const postedOn = today(ctx);
  if (approve) await assertPeriodOpen(ctx, postedOn);
  if (approve && tx.opening_id && n(tx.amount) > (await openingLeft(ctx, await get(ctx, 'billing_transaction', String(tx.opening_id)), String(tx.id))) + 0.005) throw badRequest('The member paid part of this balance after the request. Reject it and ask for what is left.');
  const saved = await update(ctx, 'billing_transaction', transactionId, { status: approve ? 'posted' : 'rejected', approved_by: ctx.user.id, approved_at: now().toISOString(), posted_on: postedOn, ...(note ? { notes: [tx.notes, note].filter(Boolean).join(' | ') } : {}) }, approve ? `${what === 'refund' ? 'Refund' : 'Write-off'} approved` : `${what === 'refund' ? 'Refund' : 'Write-off'} not approved`);
  if (approve) {
    if (tx.service_line_id) await recomputeLine(ctx, String(tx.service_line_id));
    if (tx.claim_id) await recomputeClaim(ctx, String(tx.claim_id));
    if (tx.service_line_id) {
      const line = await get(ctx, 'service_line', String(tx.service_line_id));
      if (tx.type === 'write_off' && n(line.balance) <= 0.005) for (const w of await rows(ctx, 'work_item', `t.service_line_id = $2 and t.status not in ('resolved', 'written_off')`, [line.id])) await update(ctx, 'work_item', w.id, { status: 'written_off', outcome_code: n(line.paid) > 0 ? 'partially_paid' : 'upheld_written_off', close_cause: w.close_cause ?? causeFromCategory(w.root_cause), outcome: 'Written off with approval', deadline: null, follow_up_on: null });
    }
    // Follow-up on the claim as a whole (no charge named) ends as well once nothing on the claim is open: it stayed "open" on a claim with a balance of zero.
    if (tx.type === 'write_off' && tx.claim_id) {
      const whole = await get(ctx, 'claim', String(tx.claim_id));
      if (n(whole.balance) <= 0.005) for (const w of await rows(ctx, 'work_item', `t.claim_id = $2 and t.service_line_id is null and t.status not in ('resolved', 'written_off')`, [whole.id])) await update(ctx, 'work_item', w.id, { status: 'written_off', outcome_code: n(whole.total_paid) > 0 ? 'partially_paid' : 'upheld_written_off', close_cause: w.close_cause ?? causeFromCategory(w.root_cause), outcome: 'Written off with approval', deadline: null, follow_up_on: null });
    }
  }
  return saved;
}

/**
 * Undoes an approved write-off with a reversing ledger entry; the original entry stays (BILL-219). The balance comes
 * back, and the follow-up item it closed opens again.
 */
export async function reverseWriteOff(ctx: Ctx, transactionId: string, reason: string): Promise<RecordRow> {
  const tx = await get(ctx, 'billing_transaction', transactionId);
  if (tx.type !== 'write_off' || tx.status !== 'posted' || tx.reverses_id) throw badRequest('Only an approved write-off can be reversed.');
  if ((await rows(ctx, 'billing_transaction', `t.reverses_id = $2 and t.status = 'posted'`, [transactionId], 'limit 1')).length) throw badRequest('This write-off was already reversed.');
  if (reason.trim().length < 5) throw badRequest('Reason is required.');
  const postedOn = today(ctx);
  await assertPeriodOpen(ctx, postedOn);
  const entry = await postEntry(ctx, { type: 'write_off', amount: round2(-n(tx.amount)), posted_on: postedOn, claim_id: tx.claim_id, service_line_id: tx.service_line_id, opening_id: tx.opening_id ?? null, member_id: tx.member_id, payer_id: tx.payer_id, write_off_reason: tx.write_off_reason, reason_text: `Reversal: ${fits(reason.trim(), 240, 'reason')}`, reverses_id: tx.id, requested_by: ctx.user.id });
  if (tx.service_line_id) await recomputeLine(ctx, String(tx.service_line_id));
  if (tx.claim_id) await recomputeClaim(ctx, String(tx.claim_id));
  const closed = tx.opening_id ? [] : await rows(ctx, 'work_item', `t.status in ('written_off', 'resolved') and t.outcome_code in ('upheld_written_off', 'partially_paid') and ($2::uuid is null or t.service_line_id = $2 or (t.service_line_id is null and t.claim_id = $3))`, [tx.service_line_id ?? null, tx.claim_id ?? null]);
  for (const w of closed) await update(ctx, 'work_item', w.id, { status: 'working', outcome: null }, `Write-off reversed: ${reason.trim()}`);
  return entry;
}

/**
 * A second person approves returning an overpayment before anyone marks it returned (BILL-275). The approver cannot be
 * the person who confirmed the amount or who is working the case, unless the single-person exception is on.
 */
export async function approveOverpaymentReturn(ctx: Ctx, caseId: string): Promise<RecordRow> {
  const c = await get(ctx, 'overpayment_case', caseId);
  if (['repaid', 'recouped', 'closed'].includes(String(c.status))) throw badRequest('This overpayment is already settled.');
  if (c.approved_by) throw badRequest('Returning this overpayment was already approved.');
  // Approving the notice is itself a second person's check, so it does not count as working the case.
  const worked = [c.assignee_id, c.notice_approved_by === ctx.user.id ? null : c.updated_by];
  if (twoPeopleRequired(ctx) && worked.includes(ctx.user.id)) throw forbidden('You are working this overpayment, so someone else must approve returning it.');
  return update(ctx, 'overpayment_case', caseId, { approved_by: ctx.user.id }, `Return of ${Number(c.amount ?? 0).toFixed(2)} approved`);
}

/** Ledger entry types that lower what is still owed on a charge (as recomputeLine counts them); the rest move money between parties or only record a decision. */
const REDUCES = ['payment', 'recoupment', 'patient_payment', 'refund', 'adjustment', 'other_adjustment', 'write_off'];

/**
 * The member's account ledger: every billed charge and every ledger entry on them, by date, with who posted it and the
 * running balance still owed by payers and the member together (BILL-232). Follows Tebra's patient account ledger.
 * The last running balance always equals the sum of the charges' balances.
 */
export async function memberLedger(ctx: Ctx, memberId: string) {
  await get(ctx, 'member', memberId);
  const charges = await rows(ctx, 'service_line', `t.member_id = $2 and t.voided_at is null and (t.claim_id is not null or t.status in ('on_claim', 'paid', 'denied', 'written_off'))`, [memberId], 'order by t.service_date asc, t.number asc');
  const ids = charges.map((c) => c.id);
  const entries = ids.length ? await rows(ctx, 'billing_transaction', `t.service_line_id = any($2::uuid[]) and t.status = 'posted'`, [ids], 'order by t.posted_on asc, coalesce(t.approved_at, t.created_at) asc') : [];
  const people = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...new Set(entries.map((e) => String(e.created_by ?? '')).filter(Boolean))]])).map((u) => [u.id, u.name]));
  const byId = new Map(charges.map((c) => [c.id, c]));
  type Item = { date: string; order: number; kind: 'charge' | 'entry'; id: string; number: string | null; chargeNumber: string | null; claimId: string | null; type: string; description: string; amount: number; change: number; by: string | null };
  const items: Item[] = [
    ...charges.map((c): Item => ({ date: String(isoDate(c.service_date) ?? ''), order: 0, kind: 'charge', id: c.id, number: String(c.number), chargeNumber: String(c.number), claimId: (c.claim_id as string) ?? null, type: 'charge', description: `${c.service_code ?? ''} ${modifiersOf(c).join(' ')}`.trim() + ` × ${n(c.units)}`, amount: n(c.charge), change: n(c.charge), by: null })),
    ...entries.map((e): Item => {
      const line = byId.get(String(e.service_line_id));
      return { date: String(isoDate(e.posted_on) ?? ''), order: 1, kind: 'entry', id: e.id, number: (e.number as string) ?? null, chargeNumber: line ? String(line.number) : null, claimId: (e.claim_id as string) ?? null, type: String(e.type), description: [e.group_code && e.reason_code ? `${e.group_code}-${e.reason_code}` : null, e.reason_text, e.reference].filter(Boolean).map((x) => String(x).replace(/\.$/, '')).join(', '), amount: n(e.amount), change: REDUCES.includes(String(e.type)) ? -n(e.amount) : 0, by: people.get(String(e.created_by ?? '')) ?? null };
    }),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
  let running = 0;
  const lines = items.map((i) => { running = round2(running + i.change); return { ...i, balance: running }; });
  return { memberId, balance: running, accountBalance: round2(charges.reduce((s, c) => s + n(c.balance), 0)), lines };
}

