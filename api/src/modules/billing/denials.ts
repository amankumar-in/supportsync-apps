// Working a denial to an outcome. A follow-up item shows each way forward with its own last day (correct, dispute,
// appeal), counted only from rules on the signed contract: a rule that is not entered stays "not entered", never a
// guess. Each dispute or appeal sent is a dated step with the payer's acknowledgment and decision. An item closes only
// with an outcome the records support, and a person names the root cause. Nothing here signs or sends to a payer.
import { count, usDay, usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { billingPeople } from './payer-rules.js';
import { addBusinessDays, addCalendarDays, addMonths, calendarDaysBetween, type BusinessCalendar } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { notify, systemCtx } from '../workflow/store.js';
import { billingSettings, create, get, isoDate, n, round2, rows, today, update, type Row } from './store.js';

registerDdl(
  `create table if not exists denial_step (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, work_item_id uuid not null, claim_id uuid, payer_id uuid,
     kind text not null, level int not null default 1, sent_on date not null, method text, reference text, note text, sent_late boolean not null default false,
     ack_due date, acknowledged_on date, decision_due date, decision text, decision_on date, amount_overturned numeric(12,2), decision_note text,
     ack_alerted boolean not null default false, decision_alerted boolean not null default false,
     created_by text, created_by_name text, created_at timestamptz not null, decided_by text, decided_by_name text)`,
  `alter table denial_step add column if not exists letter text`,
  `create index if not exists denial_step_item_idx on denial_step (work_item_id)`,
  `create index if not exists denial_step_agency_idx on denial_step (agency_id, sent_on)`,
);

export type StepKind = 'dispute' | 'appeal' | 'reconsideration';
export type Decision = 'overturned_full' | 'overturned_part' | 'upheld' | 'withdrawn';
export interface StepRow {
  id: string; work_item_id: string; kind: StepKind; level: number; sent_on: string; method: string | null; reference: string | null; note: string | null; sent_late: boolean;
  /** The letter as it was sent. */ letter: string | null;
  ack_due: string | null; acknowledged_on: string | null; decision_due: string | null; decision: Decision | null; decision_on: string | null; amount_overturned: number | null; decision_note: string | null;
  created_by_name: string | null; decided_by_name: string | null;
}
export interface Way {
  key: 'correct' | 'dispute' | 'appeal';
  label: string;
  /** Last day to act. Null when the contract has no rule for it. */
  deadline: string | null;
  daysLeft: number | null;
  state: 'no_rule' | 'open' | 'due_soon' | 'past';
  /** How the date was counted, or what is missing. */
  basis: string;
}

const STEP_COLUMNS = `id, work_item_id, kind, level, to_char(sent_on, 'YYYY-MM-DD') as sent_on, method, reference, note, letter, sent_late, to_char(ack_due, 'YYYY-MM-DD') as ack_due, to_char(acknowledged_on, 'YYYY-MM-DD') as acknowledged_on,
  to_char(decision_due, 'YYYY-MM-DD') as decision_due, decision, to_char(decision_on, 'YYYY-MM-DD') as decision_on, amount_overturned::float as amount_overturned, decision_note, created_by_name, decided_by_name`;
const KIND_LABEL: Record<StepKind, string> = { dispute: 'Payment dispute', appeal: 'Appeal', reconsideration: 'Request to reconsider' };
const DECISION_LABEL: Record<Decision, string> = { overturned_full: 'Overturned in full', overturned_part: 'Overturned in part', upheld: 'Upheld', withdrawn: 'Withdrawn by the agency' };
const CLOSED = ['resolved', 'written_off'];
const day = (value: unknown) => isoDate(value);
const money = (value: number) => `$${value.toFixed(2)}`;
const pos = (value: unknown) => (Number(value) > 0 ? Number(value) : null);
/** A date as people read it: Dec 19, 2026. */
const plain = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T00:00:00Z`));

async function calendarOf(ctx: Ctx): Promise<BusinessCalendar> {
  return (await agencySetup(ctx.agency.id)).calendar;
}

/** The contract the claim was billed under: the claim's charge carries it. */
async function contractOf(ctx: Ctx, item: Row): Promise<Row | null> {
  const found = await query<Row>(
    `select c.* from o_payer_contract c where c.agency_id = $1 and c.deleted_at is null and c.id = coalesce(
       (select l.contract_id from o_service_line l where l.id = $2::uuid),
       (select l.contract_id from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.claim_id = $3::uuid and l.contract_id is not null order by l.service_date limit 1))`,
    [ctx.agency.id, item.service_line_id ?? null, item.claim_id ?? null]);
  return found[0] ?? null;
}

function way(key: Way['key'], label: string, deadline: string | null, basis: string, todayIs: string, warn: number): Way {
  if (!deadline) return { key, label, deadline: null, daysLeft: null, state: 'no_rule', basis };
  const daysLeft = calendarDaysBetween(todayIs, deadline);
  return { key, label, deadline, daysLeft, state: daysLeft < 0 ? 'past' : daysLeft <= warn ? 'due_soon' : 'open', basis };
}

/**
 * Each way forward with its own last day. A correction and a dispute count from the remittance date; an appeal counts
 * from the payer's latest decision (the remittance, or the decision on the last dispute or appeal).
 */
export async function ways(ctx: Ctx, item: Row, steps?: StepRow[]): Promise<{ ways: Way[]; contract: { id: string; name: string; confirmed: boolean } | null }> {
  const contract = await contractOf(ctx, item);
  const received = day(item.notice_on) ?? day(item.received_on);
  const warn = billingSettings(ctx).followUpWarnDays;
  const todayIs = today(ctx);
  const done = (steps ?? await listSteps(ctx, String(item.id))).filter((s) => s.decision && s.decision_on);
  const lastDecision = done.length ? done[done.length - 1]!.decision_on! : received;
  const none = contract ? `The contract ${String(contract.name ?? '')} has no rule entered for this.` : 'No contract is linked to this claim, so no rule is known.';
  const from = (label: string, date: string | null) => (date ? `${label} ${plain(date)}` : '');
  const out: Way[] = [];
  const cm = pos(contract?.correction_months); const cd = pos(contract?.correction_days);
  out.push(way('correct', 'Send a corrected claim', received && cm ? addMonths(received, cm) : received && cd ? addCalendarDays(received, cd) : null,
    received && cm ? `${cm} ${cm === 1 ? 'month' : 'months'} from the ${from('remittance date', received)}.` : received && cd ? `${cd} days from the ${from('remittance date', received)}.` : none, todayIs, warn));
  const dm = pos(contract?.dispute_months); const dd = pos(contract?.dispute_days);
  out.push(way('dispute', 'Dispute the payment', received && dm ? addMonths(received, dm) : received && dd ? addCalendarDays(received, dd) : null,
    received && dm ? `${dm} ${dm === 1 ? 'month' : 'months'} from the ${from('remittance date', received)}.` : received && dd ? `${dd} days from the ${from('remittance date', received)}.` : none, todayIs, warn));
  const ad = pos(contract?.appeal_days);
  out.push(way('appeal', 'Appeal the decision', ad && lastDecision ? addCalendarDays(lastDecision, ad) : null, ad && lastDecision ? `${ad} days from the ${from('payer’s decision on', lastDecision)}.` : none, todayIs, warn));
  return { ways: out, contract: contract ? { id: String(contract.id), name: String(contract.name ?? ''), confirmed: contract.terms_confirmed === true } : null };
}

export const listSteps = (ctx: Ctx, itemId: string) => query<StepRow>(`select ${STEP_COLUMNS} from denial_step where agency_id = $1 and work_item_id = $2 order by sent_on, created_at`, [ctx.agency.id, itemId]);

async function stepById(ctx: Ctx, stepId: string): Promise<StepRow> {
  const [step] = await query<StepRow>(`select ${STEP_COLUMNS} from denial_step where agency_id = $1 and id = $2`, [ctx.agency.id, stepId]);
  if (!step) throw notFound('That dispute or appeal was not found.');
  return step;
}

/** One line in the item's work log, in the format the screen reads. */
export function logged(ctx: Ctx, item: Row, what: string, text: string): string {
  const when = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone || 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(now());
  const line = `[${when} · ${ctx.user.name} · ${what}] ${usDays(text.trim())}`;
  return String(item.action_taken ?? '').trim() ? `${String(item.action_taken).trim()}\n${line}` : line;
}

interface Money { balance: number; paid: number; writtenOff: number; /** What the contract rate gives. Zero when no rate is on file. */ expected: number }
/** The balance still owed on what this item is about: its charge, or every charge on its claim. */
async function balanceOf(ctx: Ctx, item: Row): Promise<Money> {
  const lines = item.service_line_id ? await rows(ctx, 'service_line', 't.id = $2', [item.service_line_id]) : await rows(ctx, 'service_line', 't.claim_id = $2', [item.claim_id]);
  return { balance: round2(lines.reduce((s, l) => s + n(l.balance), 0)), paid: round2(lines.reduce((s, l) => s + n(l.paid), 0)), writtenOff: round2(lines.reduce((s, l) => s + n(l.written_off), 0)), expected: round2(lines.reduce((s, l) => s + n(l.expected), 0)) };
}

/** Everything the follow-up screen needs to work the item: ways forward, steps, the balance and what closing would need. */
export async function view(ctx: Ctx, itemId: string) {
  const item = await get(ctx, 'work_item', itemId);
  const steps = await listSteps(ctx, itemId);
  const w = await ways(ctx, item, steps);
  const money_ = await balanceOf(ctx, item);
  const noteId = item.service_line_id ? ((await rows(ctx, 'service_line', 't.id = $2', [item.service_line_id]))[0]?.note_id as string | null) ?? null : null;
  return {
    ...w, steps, ...money_, noteId, playbook: await playbookFor(ctx, (item.payer_id as string | null) ?? null, String(item.payer_reason_codes ?? '')),
    closing: closable(item, money_), open: steps.find((s) => !s.decision) ?? null, faulty: await faultyField(ctx, item), letters: await lettersFor(ctx, (item.payer_id as string | null) ?? null, String(item.payer_reason_codes ?? '')),
  };
}

function closable(item: Row, m: Money): Array<{ outcome: string; ok: boolean; why: string }> {
  const type = String(item.type);
  const zero = m.balance <= 0.005;
  // Short of what was due: less than the contract rate came in, or part was written off.
  const short = m.writtenOff > 0.005 || (m.expected > 0 && m.paid < m.expected - 0.005);
  const out: Array<{ outcome: string; ok: boolean; why: string }> = [];
  if (['denial', 'underpayment', 'dispute', 'appeal', 'no_response'].includes(type)) {
    const owed = `${money(m.balance)} is still owed on the charge. Post the payment first.`;
    out.push({ outcome: 'paid', ok: zero && m.paid > 0 && !short, why: zero && m.paid > 0 && !short ? '' : !zero ? owed : m.paid <= 0 ? 'No payment is posted for this.' : m.writtenOff > 0.005 ? 'Part of this was written off, so it is not paid in full.' : `${money(m.paid)} is posted and the contract rate gives ${money(m.expected)}, so it is not paid in full.` });
    out.push({ outcome: 'partially_paid', ok: zero && m.paid > 0 && short, why: zero && m.paid > 0 && short ? '' : m.paid <= 0 ? 'No payment is posted for this.' : zero ? 'The full contract amount is posted, so this is paid.' : `${money(m.balance)} is still owed on the charge. Post the payment, then ask to write off what the payer will not pay.` });
    out.push({ outcome: 'upheld_written_off', ok: zero && m.writtenOff > 0.005 && m.paid <= 0, why: zero && m.writtenOff > 0.005 && m.paid <= 0 ? '' : m.paid > 0 ? 'A payment is posted, so this is partly paid.' : 'No approved write-off covers the balance. Ask to write it off; a second person approves it.' });
  }
  if (type === 'rejection') out.push({ outcome: 'accepted', ok: true, why: '' });
  if (type === 'no_response') out.push({ outcome: 'answered', ok: true, why: '' });
  if (type === 'overpayment') out.push({ outcome: 'returned', ok: true, why: '' });
  out.push({ outcome: 'withdrawn', ok: true, why: '' });
  return out;
}

export interface StepInput { kind: StepKind; level?: number; sentOn: string; method?: string | null; reference?: string | null; note?: string | null; letter?: string | null }

/** Records that a dispute or an appeal was sent. The payer's acknowledgment and decision dates are counted from the contract where it has them. */
export async function recordStep(ctx: Ctx, itemId: string, input: StepInput): Promise<{ item: RecordRow; step: StepRow }> {
  const item = await get(ctx, 'work_item', itemId);
  if (CLOSED.includes(String(item.status))) throw badRequest('This item is closed. Reopen it before recording a dispute or an appeal.');
  if (item.type === 'rejection') throw badRequest('A rejected claim was never processed, so there is nothing to dispute. Correct it and send it again.');
  const todayIs = today(ctx);
  if (input.sentOn > todayIs) throw badRequest('The date sent cannot be in the future.');
  const steps = await listSteps(ctx, itemId);
  if (steps.some((s) => !s.decision)) throw conflict('The payer has not decided the last one yet. Record its decision first.');
  const level = input.level ?? steps.filter((s) => s.kind === input.kind).length + 1;
  const w = await ways(ctx, item, steps);
  const limit = w.ways.find((x) => x.key === (input.kind === 'appeal' ? 'appeal' : 'dispute'))?.deadline ?? null;
  const contract = await contractOf(ctx, item);
  const calendar = await calendarOf(ctx);
  const ack = pos(contract?.dispute_ack_business_days); const decide = pos(contract?.dispute_decision_business_days);
  const ackDue = ack ? addBusinessDays(input.sentOn, ack, calendar) : null;
  const decisionDue = decide ? addBusinessDays(input.sentOn, decide, calendar) : null;
  const [made] = await query<{ id: string }>(
    `insert into denial_step (agency_id, work_item_id, claim_id, payer_id, kind, level, sent_on, method, reference, note, sent_late, ack_due, decision_due, created_by, created_by_name, created_at, letter)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
    [ctx.agency.id, itemId, item.claim_id ?? null, item.payer_id ?? null, input.kind, level, input.sentOn, input.method?.trim() || null, input.reference?.trim() || null, input.note?.trim() || null,
      Boolean(limit && input.sentOn > limit), ackDue, decisionDue, ctx.user.id, ctx.user.name, now(), input.letter?.trim() || null]);
  const text = `${KIND_LABEL[input.kind]}, level ${level}, sent ${usDay(input.sentOn)}${input.method ? ` by ${input.method.trim()}` : ''}${input.reference ? `. Reference ${input.reference.trim()}` : ''}${limit && input.sentOn > limit ? `. Sent after the last day (${usDay(limit)})` : ''}${input.note ? `. ${input.note.trim()}` : ''}`;
  const saved = await update(ctx, 'work_item', itemId, {
    status: 'appealed', appeal_reference: input.reference?.trim() || item.appeal_reference || null, follow_up_on: ackDue ?? decisionDue ?? null, deadline: null,
    deadline_basis: decisionDue ? `The payer’s decision is expected by ${usDay(decisionDue)}.` : 'Waiting for the payer’s decision. The contract has no day count for it.', deadline_alert_stage: 0,
    action_taken: logged(ctx, item, 'Sent a letter or form', text),
  }, `${KIND_LABEL[input.kind]} recorded as sent`);
  return { item: saved, step: await stepById(ctx, made!.id) };
}

export async function recordAcknowledgment(ctx: Ctx, stepId: string, on: string): Promise<StepRow> {
  const step = await stepById(ctx, stepId);
  if (step.decision) throw badRequest('The payer already decided this one.');
  if (on < step.sent_on || on > today(ctx)) throw badRequest('The acknowledgment date must be on or after the date sent, and not in the future.');
  await query(`update denial_step set acknowledged_on = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, stepId, on]);
  const item = await get(ctx, 'work_item', step.work_item_id);
  await update(ctx, 'work_item', step.work_item_id, { follow_up_on: step.decision_due ?? item.follow_up_on ?? null, action_taken: logged(ctx, item, 'Answer from the payer', `The payer acknowledged the ${KIND_LABEL[step.kind].toLowerCase()} on ${on}.`) });
  return stepById(ctx, stepId);
}

export interface DecisionInput { decision: Decision; on: string; amount?: number | null; note?: string | null }

/**
 * Records the payer's decision on a dispute or an appeal. An overturned amount is what the payer agreed to pay; it is
 * not a payment. The item stays open until the payment is posted or the balance is written off with approval.
 */
export async function recordDecision(ctx: Ctx, stepId: string, input: DecisionInput): Promise<{ item: RecordRow; step: StepRow }> {
  const step = await stepById(ctx, stepId);
  if (step.decision) throw badRequest('A decision is already recorded for this one.');
  if (input.on < step.sent_on || input.on > today(ctx)) throw badRequest('The decision date must be on or after the date sent, and not in the future.');
  const overturned = input.decision === 'overturned_full' || input.decision === 'overturned_part';
  const amount = overturned ? round2(Number(input.amount ?? 0)) : 0;
  if (overturned && !(amount > 0)) throw badRequest('Enter the amount the payer agreed to pay.');
  const item = await get(ctx, 'work_item', step.work_item_id);
  if (overturned && amount > n(item.amount) + 0.005 && n(item.amount) > 0) throw badRequest(`The amount overturned cannot be more than the amount at stake (${money(n(item.amount))}).`);
  await query(`update denial_step set decision = $3, decision_on = $4, amount_overturned = $5, decision_note = $6, decided_by = $7, decided_by_name = $8 where agency_id = $1 and id = $2`,
    [ctx.agency.id, stepId, input.decision, input.on, overturned ? amount : null, input.note?.trim() || null, ctx.user.id, ctx.user.name]);
  const contract = await contractOf(ctx, item);
  const steps = await listSteps(ctx, step.work_item_id);
  const left = (await ways(ctx, item, steps)).ways; const appeal = left.find((x) => x.key === 'appeal');
  // The appeal's own last day, or else the first last day of another way that is still open.
  const next = appeal?.deadline ? appeal : left.filter((x) => x.deadline && x.deadline >= today(ctx)).sort((a, b) => a.deadline!.localeCompare(b.deadline!))[0] ?? appeal;
  const expected = pos(contract?.expected_payment_days);
  const total = round2(steps.reduce((s, x) => s + n(x.amount_overturned), 0));
  const text = `Payer’s decision on the ${KIND_LABEL[step.kind].toLowerCase()} (level ${step.level}) on ${usDay(input.on)}: ${DECISION_LABEL[input.decision]}${overturned ? `, ${money(amount)}` : ''}${input.note ? `. ${input.note.trim()}` : ''}`;
  const patch: Row = { status: 'working', overturned: total, action_taken: logged(ctx, item, 'Answer from the payer', text), deadline_alert_stage: 0 };
  if (overturned) Object.assign(patch, { deadline: null, follow_up_on: expected ? addCalendarDays(input.on, expected) : null, deadline_basis: `The payer agreed to pay ${money(amount)}. Waiting for the payment${expected ? `, usually within ${count(expected, 'day')}` : ''}.` });
  else if (input.decision === 'upheld') Object.assign(patch, { deadline: next?.deadline ?? null, follow_up_on: null, deadline_basis: next?.deadline ? `${next.key === 'appeal' ? 'Last day to appeal this decision' : `${next.label}`}: ${next.basis}` : `The payer upheld its decision. ${next?.basis ?? ''}`.trim() });
  else Object.assign(patch, { deadline: null, follow_up_on: null, deadline_basis: null });
  const saved = await update(ctx, 'work_item', step.work_item_id, patch, `Payer’s decision recorded: ${DECISION_LABEL[input.decision]}`);
  return { item: saved, step: await stepById(ctx, stepId) };
}

/** The category a reason code suggested when the item opened, as the root cause to start from when the engine closes an item itself. */
const CAUSE_FROM_CATEGORY: Record<string, string> = {
  eligibility: 'eligibility', authorization: 'authorization_missing', coding: 'coding_modifier', duplicate: 'duplicate', timely_filing: 'timely_filing', missing_information: 'documentation',
  provider_enrollment: 'provider_identifiers', coordination_of_benefits: 'other_coverage', payer_error: 'plan_processing_error', medical_necessity: 'documentation', other: 'other',
};
export const causeFromCategory = (category: unknown): string => CAUSE_FROM_CATEGORY[String(category ?? '')] ?? 'other';

/** What came in because of the follow-up. An underpayment opens after a first payment: only what was paid beyond that one is recovered. */
const recoveredOf = (item: Row, m: Money): number => { const first = item.type === 'underpayment' ? Math.max(0, m.expected - n(item.amount)) : 0; const since = round2(Math.max(0, m.paid - first)); return Math.min(since, n(item.amount) || since); };

export interface CloseInput { outcome: string; cause?: string | null; reason?: string | null; note?: string | null }

/** Closes an item with an outcome the records support. The person names the root cause; a withdrawal needs its reason. */
export async function close(ctx: Ctx, itemId: string, input: CloseInput): Promise<RecordRow> {
  const item = await get(ctx, 'work_item', itemId);
  if (CLOSED.includes(String(item.status))) throw badRequest('This item is already closed.');
  const steps = await listSteps(ctx, itemId);
  if (steps.some((s) => !s.decision) && input.outcome !== 'withdrawn') throw badRequest('A dispute or an appeal is still waiting for the payer. Record its decision first, or withdraw the item with a reason.');
  const check = closable(item, await balanceOf(ctx, item)).find((c) => c.outcome === input.outcome);
  if (!check) throw badRequest('That outcome does not fit this kind of item.');
  if (!check.ok) throw badRequest(check.why);
  const needsCause = ['denial', 'underpayment', 'dispute', 'appeal'].includes(String(item.type));
  if (needsCause && !input.cause) throw badRequest('Choose the root cause, so reports can show why this money was at risk.');
  const reason = input.reason?.trim() ?? '';
  if (input.outcome === 'withdrawn' && reason.length < 5) throw badRequest('Say why this item is withdrawn.');
  const label = { paid: 'Paid', partially_paid: 'Partially paid', upheld_written_off: 'Denial upheld, write-off approved', withdrawn: `Withdrawn: ${reason}`, accepted: 'Corrected and accepted by the payer', answered: 'The payer answered', returned: 'Money returned to the payer' }[input.outcome] ?? input.outcome;
  const m = await balanceOf(ctx, item);
  return update(ctx, 'work_item', itemId, {
    status: input.outcome === 'upheld_written_off' ? 'written_off' : 'resolved', outcome_code: input.outcome, close_cause: input.cause ?? null, outcome: label.slice(0, 250), deadline: null, follow_up_on: null, deadline_basis: null,
    ...(['paid', 'partially_paid'].includes(input.outcome) ? { recovered: recoveredOf(item, m) } : {}),
    action_taken: logged(ctx, item, 'Closed', `${label}${input.note?.trim() ? `. ${input.note.trim()}` : ''}`),
  }, `Closed: ${label}`);
}

export async function reopen(ctx: Ctx, itemId: string, why: string): Promise<RecordRow> {
  const item = await get(ctx, 'work_item', itemId);
  if (!CLOSED.includes(String(item.status))) throw badRequest('This item is open.');
  if (why.trim().length < 5) throw badRequest('Say why this item is reopened.');
  const w = await ways(ctx, item);
  const nearest = w.ways.filter((x) => x.deadline && x.state !== 'past').sort((a, b) => a.deadline!.localeCompare(b.deadline!))[0];
  return update(ctx, 'work_item', itemId, { status: 'working', deadline: nearest?.deadline ?? null, deadline_basis: nearest ? `${nearest.label}: ${nearest.basis}` : null, action_taken: logged(ctx, item, 'Reopened', why) }, `Reopened: ${why.trim()}`);
}

/**
 * When a correction needs a change to a signed note, the note's author gets a task to add an amendment. Billing never
 * changes a note; the task says what the claim needs, without the note's text.
 */
export async function askForAmendment(ctx: Ctx, itemId: string, what: string): Promise<{ task: RecordRow; item: RecordRow }> {
  const item = await get(ctx, 'work_item', itemId);
  if (what.trim().length < 10) throw badRequest('Say what needs to change, in a sentence the note’s author can act on.');
  const line = item.service_line_id ? (await rows(ctx, 'service_line', 't.id = $2', [item.service_line_id]))[0] : (await rows(ctx, 'service_line', 't.claim_id = $2 and t.note_id is not null', [item.claim_id], 'order by t.service_date limit 1'))[0];
  if (!line?.note_id) throw badRequest('This charge did not come from a note, so there is no note to amend.');
  const [note] = await openTags('billing', () => query<{ id: string; number: string; author_id: string | null; status: string }>(`select id, number, author_id, status from o_note where agency_id = $1 and deleted_at is null and id = $2`, [ctx.agency.id, line.note_id]));
  if (!note) throw badRequest('The note behind this charge was not found.');
  if (!note.author_id) throw badRequest('The note has no author on record. Ask a supervisor who should amend it.');
  const task = await createTask(ctx, {
    subject: `Add an amendment to note ${note.number}: billing needs a correction`, priority: 'high', assignee_id: note.author_id, member_id: (item.member_id as string | null) ?? null, type: 'follow_up',
    description: `${what.trim()}\n\nThe signed note stays as it is. Open the note and add an amendment. Billing follow-up ${String(item.number ?? '')} is waiting for it.`, source: 'billing_follow_up', source_key: `amend:${itemId}:${note.id}`,
  });
  const saved = await update(ctx, 'work_item', itemId, { status: item.status === 'open' ? 'working' : item.status, action_taken: logged(ctx, item, 'Asked the care team for a fix', `Asked the author of note ${note.number} for an amendment: ${what.trim()}`) }, 'Amendment requested from the note’s author');
  await notify(ctx.agency.id, note.author_id, { title: `Billing needs an amendment to note ${note.number}`, body: 'A task with what is needed is in your list.', link: `/notes/${note.id}`, kind: 'action' });
  return { task, item: saved };
}

/** The fix is no longer waited for once the follow-up item is settled: its open amendment task closes with it. */
export async function closeAmendments(ctx: Ctx, itemId: string): Promise<void> {
  for (const t of await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and deleted_at is null and source_key like $2 and status not in ('done', 'cancelled')`, [ctx.agency.id, `amend:${itemId}:%`])) await closeTask(ctx, t.source_key);
}

/** "CO-197 | N54" as the codes alone: 197, N54. */
const codeTokens = (codes: string) => [...new Set(codes.toUpperCase().split(/[^A-Z0-9]+/).filter((t) => t && !/^(CO|PR|OA|PI|CR)$/.test(t)).map((t) => t.replace(/^(CO|PR|OA|PI|CR)(?=\d)/, '')))];

// ----- The field a denial speaks of -----
type Spot = [object: 'service_line' | 'coverage' | 'member' | 'billing_provider', field: string, label: string];
const LINE = (field: string, label: string): Spot => ['service_line', field, label]; const MEMBER_ID: Spot = ['coverage', 'member_number_text', 'Member ID']; const NPI: Spot = ['billing_provider', 'npi', 'Billing provider NPI'];
/** National remark codes (RARC) that name one field. They say more than the reason code they come with, so they are read first. */
const REMARK_SPOT: Record<string, Spot> = {
  N382: MEMBER_ID, MA27: MEMBER_ID, N329: ['member', 'date_of_birth', 'Date of birth'], MA39: ['member', 'sex_at_birth', 'Sex'], M76: LINE('diagnosis_1', 'Diagnosis'), MA63: LINE('diagnosis_1', 'Diagnosis'), M51: LINE('service_code', 'Service code'), M20: LINE('service_code', 'Service code'),
  M52: LINE('service_date', 'Date of service'), M59: LINE('service_date', 'Date of service'), M53: LINE('units', 'Units'), M77: LINE('place_of_service', 'Place of service'), M50: LINE('revenue_code', 'Revenue code'), M79: LINE('charge', 'Charge amount'), N822: LINE('modifier_1', 'Modifier'), N823: LINE('modifier_1', 'Modifier'),
  N519: LINE('modifier_1', 'Modifier'), N255: ['billing_provider', 'taxonomy', 'Billing provider taxonomy code'], N256: ['billing_provider', 'legal_name', 'Billing provider name'], N257: NPI,
};
/** National reason codes (CARC) that name one field. Codes that only give a decision (not covered, timely filing) are not here: there is no field to correct. */
const REASON_SPOT: Record<string, Spot> = {
  '4': LINE('modifier_1', 'Modifier'), '182': LINE('modifier_1', 'Modifier'), '236': LINE('modifier_1', 'Modifier'), '5': LINE('place_of_service', 'Place of service'), '6': LINE('service_code', 'Service code'), '7': LINE('service_code', 'Service code'), '8': LINE('service_code', 'Service code'), '181': LINE('service_code', 'Service code'),
  '9': LINE('diagnosis_1', 'Diagnosis'), '10': LINE('diagnosis_1', 'Diagnosis'), '11': LINE('diagnosis_1', 'Diagnosis'), '12': LINE('diagnosis_1', 'Diagnosis'), '146': LINE('diagnosis_1', 'Diagnosis'), '167': LINE('diagnosis_1', 'Diagnosis'), '13': LINE('service_date', 'Date of service'), '14': ['member', 'date_of_birth', 'Date of birth'],
  '15': LINE('authorization_id', 'Authorization'), '197': LINE('authorization_id', 'Authorization'), '198': LINE('authorization_id', 'Authorization'), '31': MEMBER_ID, '140': MEMBER_ID, '199': LINE('revenue_code', 'Revenue code'), '206': NPI, '207': NPI, '208': NPI,
};
export interface Faulty { object: string; id: string; field: string; label: string; code: string }
/** The record and field to look at first, from the payer's own codes. Null when they name none. */
export async function faultyField(ctx: Ctx, item: Row): Promise<Faulty | null> {
  if (!['denial', 'underpayment'].includes(String(item.type))) return null;
  const tokens = codeTokens(String(item.payer_reason_codes ?? '')); const code = tokens.find((t) => REMARK_SPOT[t]) ?? tokens.find((t) => REASON_SPOT[t]); if (!code) return null;
  const [object, field, label] = (REMARK_SPOT[code] ?? REASON_SPOT[code])!; const claim = item.claim_id ? await get(ctx, 'claim', String(item.claim_id)) : null;
  const id = object === 'service_line' ? item.service_line_id : object === 'coverage' ? claim?.coverage_id : object === 'member' ? item.member_id : claim?.billing_provider_id;
  return id ? { object, id: String(id), field, label, code } : null;
}

/** The agency's own letters for these codes, the payer's own first. */
export async function lettersFor(ctx: Ctx, payerId: string | null, codes: string): Promise<Array<{ code: string; kind: string; text: string; payerSpecific: boolean }>> {
  const tokens = codeTokens(codes); if (!tokens.length) return [];
  const found = await query<{ code: string; kind: string | null; text: string; own: boolean }>(
    `select upper(reason_code) as code, letter_kind as kind, letter as text, payer_id is not null as own from o_denial_playbook where agency_id = $1 and deleted_at is null and coalesce(active, true) and coalesce(trim(letter), '') <> '' and upper(reason_code) = any($2::text[]) and (payer_id is null or payer_id = $3::uuid)
      order by payer_id is null, array_position($2::text[], upper(reason_code))`, [ctx.agency.id, tokens, payerId]);
  return found.map((f) => ({ code: f.code, kind: f.kind ?? 'appeal', text: f.text, payerSpecific: f.own }));
}

// ----- The agency's playbook: what to do for a reason code, per payer -----
export interface PlaybookEntry { id: string; code: string; payerSpecific: boolean; category: string | null; action: string }

/** The agency's own advice for these reason codes. A payer's own entry wins over one for all payers. Never changes a claim. */
export async function playbookFor(ctx: Ctx, payerId: string | null, codes: string): Promise<PlaybookEntry[]> {
  const tokens = codeTokens(codes);
  if (!tokens.length) return [];
  const found = await query<{ id: string; reason_code: string; payer_id: string | null; category: string | null; action: string }>(
    `select id, upper(reason_code) as reason_code, payer_id, category, action from o_denial_playbook where agency_id = $1 and deleted_at is null and coalesce(active, true) and upper(reason_code) = any($2::text[]) and (payer_id is null or payer_id = $3::uuid)`,
    [ctx.agency.id, tokens, payerId]);
  return tokens.flatMap((code) => {
    const mine = found.filter((f) => f.reason_code === code);
    const best = mine.find((f) => f.payer_id) ?? mine[0];
    return best ? [{ id: best.id, code, payerSpecific: Boolean(best.payer_id), category: best.category, action: best.action }] : [];
  });
}

// ----- Alerts -----
async function holders(agencyId: string, permission: string): Promise<string[]> {
  const found = await query<{ user_id: string }>(`select distinct m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and (r.permissions @> array[$2]::text[] or r.permissions @> array['*']::text[])`, [agencyId, permission]);
  return found.map((f) => f.user_id);
}

/**
 * Tells the owner and the people who approve write-offs when an item's last day comes into the warning window, again
 * three days before it, and once when it has passed. Each stage is sent once. Also tells the owner when a payer's
 * acknowledgment or decision is later than the contract's day count, and reminds daily about an overpayment that is
 * close to its return date. The text carries no member name.
 */
/**
 * Charges that are on no claim yet and close to the contract's last day to file (BILL-025). Told at the warning window, three days before, and once the day has passed:
 * the billing owner and backup of the payer and program, and the supervisors. One message per person, with counts and no names.
 */
export async function filingAlerts(ctx: Ctx): Promise<number> {
  const day = today(ctx); const found = await query<{ id: string; left: number; stage: number; contract_id: string | null; payer_id: string | null; program_id: string | null }>(
    `select id, (filing_deadline - $2::date)::int as left, coalesce(deadline_alert_stage, 0)::int as stage, contract_id, payer_id, program_id from o_service_line where agency_id = $1 and deleted_at is null and voided_at is null and claim_id is null and status in ('ready', 'held', 'encounter_only') and filing_deadline is not null and filing_deadline <= ($2::date + $3::int)`, [ctx.agency.id, day, billingSettings(ctx).filingWarnDays]);
  const due = found.map((l) => ({ ...l, now: l.left < 0 ? 3 : l.left <= 3 ? 2 : 1 })).filter((l) => l.now > l.stage); if (!due.length) return 0;
  const supervisors = (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'supervisor'`, [ctx.agency.id])).map((r) => r.user_id);
  const cache = new Map<string, string[]>(); const perPerson = new Map<string, typeof due>();
  for (const l of due) { const key = `${l.contract_id}|${l.payer_id}|${l.program_id}`; if (!cache.has(key)) cache.set(key, await billingPeople(ctx, { contractId: l.contract_id, payerId: l.payer_id, programId: l.program_id })); for (const who of new Set([...cache.get(key)!, ...supervisors])) perPerson.set(who, [...(perPerson.get(who) ?? []), l]); }
  for (const [who, list] of perPerson) {
    const past = list.filter((l) => l.left < 0).length; const open = list.length - past; const least = Math.min(...list.filter((l) => l.left >= 0).map((l) => l.left));
    await notify(ctx.agency.id, who, { title: open ? `${count(open, 'charge')} not on a claim: ${least === 0 ? 'today is the last day to file' : `${count(least, 'day')} left to file`}` : `${count(past, 'charge')} not on a claim: the last day to file has passed`, body: open && past ? `For ${count(past, 'other charge')} the last day to file has passed.` : 'Clear the holds and build the claims.', link: '/billing/charges?tab=all&sort=filing_deadline', kind: 'action' });
  }
  for (const stage of [1, 2, 3]) { const ids = due.filter((l) => l.now === stage).map((l) => l.id); if (ids.length) await query(`update o_service_line set deadline_alert_stage = $3 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids, stage]); }
  return due.length;
}
export async function runAlerts(ctx: Ctx): Promise<{ deadlines: number; payerLate: number; overpayments: number; filing: number }> {
  const filing = await filingAlerts(ctx);
  const todayIs = today(ctx);
  const warn = billingSettings(ctx).followUpWarnDays;
  const supervisors = [...new Set([...(await holders(ctx.agency.id, 'billing.write_off')), ...(await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'supervisor'`, [ctx.agency.id])).map((r) => r.user_id)])];
  let deadlines = 0; let payerLate = 0; let overpayments = 0;
  const due = await query<{ id: string; number: string; deadline: string; stage: number; assignee_id: string | null; basis: string | null }>(
    `select id, number, to_char(deadline, 'YYYY-MM-DD') as deadline, coalesce(deadline_alert_stage, 0)::int as stage, assignee_id, deadline_basis as basis from o_work_item
      where agency_id = $1 and deleted_at is null and status not in ('resolved', 'written_off') and deadline is not null and deadline <= ($2::date + $3::int)`, [ctx.agency.id, todayIs, warn]);
  for (const item of due) {
    const left = calendarDaysBetween(todayIs, item.deadline);
    const stage = left < 0 ? 3 : left <= 3 ? 2 : 1;
    if (stage <= item.stage) continue;
    const title = left < 0 ? `Follow-up ${item.number}: the last day to act has passed` : `Follow-up ${item.number}: ${left === 0 ? 'today is the last day to act' : `${left} ${left === 1 ? 'day' : 'days'} left to act`}`;
    for (const userId of new Set([item.assignee_id, ...supervisors].filter(Boolean) as string[])) await notify(ctx.agency.id, userId, { title, body: `Act by ${plain(String(item.deadline))}.${item.basis ? ` ${item.basis}` : ''}`, link: `/billing/follow-up/${item.id}`, kind: 'action' });
    await query(`update o_work_item set deadline_alert_stage = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, item.id, stage]);
    deadlines += 1;
  }
  const late = await query<{ id: string; work_item_id: string; number: string; assignee_id: string | null; kind: StepKind; ack_late: boolean; decision_late: boolean; ack_due: string | null; decision_due: string | null }>(
    `select s.id, s.work_item_id, w.number, w.assignee_id, s.kind, (s.ack_due < $2::date and s.acknowledged_on is null and not s.ack_alerted) as ack_late, (s.decision_due < $2::date and not s.decision_alerted) as decision_late,
            to_char(s.ack_due, 'YYYY-MM-DD') as ack_due, to_char(s.decision_due, 'YYYY-MM-DD') as decision_due
       from denial_step s join o_work_item w on w.id = s.work_item_id and w.deleted_at is null
      where s.agency_id = $1 and s.decision is null and ((s.ack_due < $2::date and s.acknowledged_on is null and not s.ack_alerted) or (s.decision_due < $2::date and not s.decision_alerted))`, [ctx.agency.id, todayIs]);
  for (const step of late) {
    const what = step.decision_late ? `The payer’s decision on the ${KIND_LABEL[step.kind].toLowerCase()} was expected by ${plain(String(step.decision_due))}` : `The payer’s acknowledgment of the ${KIND_LABEL[step.kind].toLowerCase()} was expected by ${plain(String(step.ack_due))}`;
    if (step.assignee_id) await notify(ctx.agency.id, step.assignee_id, { title: `Follow-up ${step.number}: the payer is late`, body: `${what}. Ask the payer and record what it says.`, link: `/billing/follow-up/${step.work_item_id}`, kind: 'action' });
    await query(`update denial_step set ack_alerted = ack_alerted or $3, decision_alerted = decision_alerted or $4 where agency_id = $1 and id = $2`, [ctx.agency.id, step.id, step.ack_late || step.decision_late, step.decision_late]);
    payerLate += 1;
  }
  const cases = await query<{ id: string; number: string; return_by: string; assignee_id: string | null }>(
    `select id, number, to_char(return_by, 'YYYY-MM-DD') as return_by, assignee_id from o_overpayment_case where agency_id = $1 and deleted_at is null and status in ('open', 'confirmed', 'notice_sent')
        and return_by is not null and return_by <= ($2::date + $3::int) and (last_alert_on is null or last_alert_on < $2::date)`, [ctx.agency.id, todayIs, warn]);
  if (cases.length) {
    const people = new Set([...(await holders(ctx.agency.id, 'billing.post')), ...supervisors]);
    for (const c of cases) {
      const left = calendarDaysBetween(todayIs, c.return_by);
      const title = left < 0 ? `Overpayment ${c.number}: the return date has passed` : `Overpayment ${c.number}: ${left === 0 ? 'the money is due back today' : `${left} ${left === 1 ? 'day' : 'days'} left to return the money`}`;
      for (const userId of new Set([c.assignee_id, ...people].filter(Boolean) as string[])) await notify(ctx.agency.id, userId, { title, body: `Return by ${usDay(c.return_by)}, with the reason in writing.`, link: `/billing/overpayments/${c.id}`, kind: 'action' });
      await query(`update o_overpayment_case set last_alert_on = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, c.id, todayIs]);
      overpayments += 1;
    }
  }
  return { deadlines, payerLate, overpayments, filing };
}

/** Runs the alerts for every agency. Called on a timer; one server at a time. */
export async function runAlertsEverywhere(): Promise<void> {
  const agencies = await query<{ id: string }>(`select id from agency`);
  for (const a of agencies) await inAgency(a.id, async () => { try { await runAlerts(await systemCtx(a.id)); } catch (error) { console.error('Follow-up alerts failed', a.id, error); } });
}

// ----- Reports -----
/** Disputes and appeals by payer and level in a period: how many were sent, how they were decided, and the amounts overturned. */
export async function appealReport(ctx: Ctx, from: string, to: string) {
  const byPayer = await query<{ payer_id: string | null; payer: string | null; kind: string; level: number; sent: number; decided: number; overturned: number; upheld: number; waiting: number; amount: number; days: number | null }>(
    `select s.payer_id, p.name as payer, s.kind, s.level, count(*)::int as sent, count(s.decision)::int as decided, count(*) filter (where s.decision in ('overturned_full', 'overturned_part'))::int as overturned,
            count(*) filter (where s.decision = 'upheld')::int as upheld, count(*) filter (where s.decision is null)::int as waiting, coalesce(sum(s.amount_overturned), 0)::float as amount,
            round(avg(s.decision_on - s.sent_on) filter (where s.decision_on is not null))::int as days
       from denial_step s left join o_payer p on p.id = s.payer_id where s.agency_id = $1 and s.sent_on between $2::date and $3::date group by s.payer_id, p.name, s.kind, s.level order by p.name nulls last, s.kind, s.level`, [ctx.agency.id, from, to]);
  const total = byPayer.reduce((t, r) => ({ sent: t.sent + r.sent, decided: t.decided + r.decided, overturned: t.overturned + r.overturned, upheld: t.upheld + r.upheld, waiting: t.waiting + r.waiting, amount: round2(t.amount + r.amount) }), { sent: 0, decided: 0, overturned: 0, upheld: 0, waiting: 0, amount: 0 });
  const causes = await query<{ cause: string | null; items: number; amount: number; recovered: number }>(
    `select close_cause as cause, count(*)::int as items, coalesce(sum(amount), 0)::float as amount, coalesce(sum(recovered), 0)::float as recovered from o_work_item
      where agency_id = $1 and deleted_at is null and status in ('resolved', 'written_off') and close_cause is not null and agency_day(agency_id, resolved_at) between $2::date and $3::date group by close_cause order by amount desc`, [ctx.agency.id, from, to]);
  return { from, to, rows: byPayer, total, causes };
}

/** Approved write-offs in a period, totalled by reason, with reversals shown against the reason they undo. */
export async function writeOffReport(ctx: Ctx, from: string, to: string) {
  const byReason = await query<{ reason: string | null; entries: number; amount: number; reversed: number }>(
    `select write_off_reason as reason, count(*) filter (where reverses_id is null)::int as entries, coalesce(sum(amount) filter (where reverses_id is null), 0)::float as amount, coalesce(-sum(amount) filter (where reverses_id is not null), 0)::float as reversed
       from o_billing_transaction where agency_id = $1 and deleted_at is null and type = 'write_off' and status = 'posted' and posted_on between $2::date and $3::date group by write_off_reason order by amount desc`, [ctx.agency.id, from, to]);
  const entries = await query<Row>(
    `select t.id, t.number, to_char(t.posted_on, 'YYYY-MM-DD') as posted_on, t.amount::float as amount, t.write_off_reason, t.notes, t.claim_id, c.number as claim_number, t.payer_id, p.name as payer, t.requested_by, t.approved_by, t.reverses_id,
            exists (select 1 from o_billing_transaction r where r.reverses_id = t.id and r.deleted_at is null and r.status = 'posted') as reversed
       from o_billing_transaction t left join o_claim c on c.id = t.claim_id left join o_payer p on p.id = t.payer_id
      where t.agency_id = $1 and t.deleted_at is null and t.type = 'write_off' and t.status = 'posted' and t.posted_on between $2::date and $3::date order by t.posted_on desc, t.created_at desc limit 500`, [ctx.agency.id, from, to]);
  return { from, to, byReason: byReason.map((r) => ({ ...r, net: round2(r.amount - r.reversed) })), total: round2(byReason.reduce((s, r) => s + r.amount - r.reversed, 0)), entries };
}

// ----- Overpayments -----
export const NOTICE_ITEMS = [
  { key: 'claim_number', label: 'The payer’s claim number' }, { key: 'service_date', label: 'The date of service' }, { key: 'member_id', label: 'The member’s ID with the payer' },
  { key: 'refund_reason', label: 'The reason for the refund, in writing' }, { key: 'backup', label: 'Backup documents (the remittance, and what shows the mistake)' },
] as const;

/** Ticks what the notice to the payer contains. The agency writes and sends the notice and the money outside the product. */
export async function saveNoticeChecklist(ctx: Ctx, caseId: string, checked: string[]): Promise<RecordRow> {
  const c = await get(ctx, 'overpayment_case', caseId);
  if (['repaid', 'recouped', 'closed'].includes(String(c.status))) throw badRequest('This overpayment is already settled.');
  const keys = NOTICE_ITEMS.map((i) => i.key as string);
  const list = [...new Set(checked.filter((k) => keys.includes(k)))];
  // Changing what the notice contains after it was approved takes the approval away.
  return update(ctx, 'overpayment_case', caseId, { notice_checklist: list, ...(c.notice_approved_by ? { notice_approved_by: null, notice_approved_at: null } : {}) }, 'Notice checklist updated');
}

export async function approveNotice(ctx: Ctx, caseId: string): Promise<RecordRow> {
  const c = await get(ctx, 'overpayment_case', caseId);
  if (['repaid', 'recouped', 'closed'].includes(String(c.status))) throw badRequest('This overpayment is already settled.');
  const checked = Array.isArray(c.notice_checklist) ? (c.notice_checklist as string[]) : [];
  const missing = NOTICE_ITEMS.filter((i) => !checked.includes(i.key));
  if (missing.length) throw badRequest(`The notice is not complete. Still missing: ${missing.map((m) => m.label.toLowerCase()).join('; ')}.`);
  if (!String(c.reason_sent ?? '').trim()) throw badRequest('Write the reason that will be given to the payer before the notice is approved.');
  return update(ctx, 'overpayment_case', caseId, { notice_approved_by: ctx.user.id, notice_approved_at: now().toISOString() }, 'Notice to the payer approved');
}

/**
 * Records that the money went back. Needs the approved notice, the written reason, the method, the date and proof.
 * Posts the return against the original charge as its own ledger entry; the payer's payment stays in the ledger.
 */
export async function recordReturn(ctx: Ctx, caseId: string, input: { method: string; on: string; proof: string }): Promise<RecordRow> {
  const c = await get(ctx, 'overpayment_case', caseId);
  if (['repaid', 'recouped', 'closed'].includes(String(c.status))) throw badRequest('This overpayment is already settled.');
  if (!c.notice_approved_by) throw badRequest('The notice to the payer has not been approved yet.');
  if (!c.approved_by) throw badRequest('Ask a second person to approve returning this overpayment first.');
  if (!String(c.reason_sent ?? '').trim()) throw badRequest('The written reason given to the payer is missing.');
  if (input.on > today(ctx)) throw badRequest('The return date cannot be in the future.');
  const amount = round2(n(c.amount));
  const { assertPeriodOpen, recomputeLine } = await import('./posting.js');
  const { recomputeClaim } = await import('./claims.js');
  await assertPeriodOpen(ctx, input.on);
  const saved = await update(ctx, 'overpayment_case', caseId, { status: 'repaid', return_method: input.method.trim(), returned_on: input.on, proof: input.proof.trim() }, `Returned ${money(amount)} to the payer`);
  if (c.service_line_id || c.claim_id) {
    await create(ctx, 'billing_transaction', { type: 'refund', status: 'posted', amount: -amount, posted_on: input.on, claim_id: c.claim_id ?? null, service_line_id: c.service_line_id ?? null, member_id: c.member_id ?? null, payer_id: c.payer_id ?? null,
      reason_text: `Overpayment ${String(c.number ?? '')} returned to the payer`.slice(0, 250), reference: input.proof.trim().slice(0, 120), requested_by: c.assignee_id ?? ctx.user.id, approved_by: c.approved_by, approved_at: now().toISOString() });
    if (c.service_line_id) await recomputeLine(ctx, String(c.service_line_id));
    if (c.claim_id) await recomputeClaim(ctx, String(c.claim_id));
  }
  for (const w of await rows(ctx, 'work_item', `t.type = 'overpayment' and t.status not in ('resolved', 'written_off') and t.claim_id = $2`, [c.claim_id ?? null])) {
    await update(ctx, 'work_item', w.id, { status: 'resolved', outcome_code: 'returned', outcome: 'Money returned to the payer', action_taken: logged(ctx, w, 'Closed', `Overpayment ${String(c.number ?? '')} returned on ${usDay(input.on)}.`) });
  }
  return saved;
}
