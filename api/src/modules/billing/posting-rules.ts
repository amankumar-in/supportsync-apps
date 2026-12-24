// Turns one payer decision on one service line into ledger entries and a result. Plain calculation,
// shared by electronic remittances (835) and remittances typed in by hand.
//
// What each adjustment group does to the balance:
//   CO (contractual) and OA/PI on a paid line   -> adjustment: the agency no longer expects this money.
//   PR (patient responsibility)                 -> stays owed, by the member or the next payer.
//   Anything on a line the payer paid nothing for, with a reason that is not "paid as agreed"
//                                               -> denial: the full amount stays owed until a person
//                                                  corrects, disputes or writes it off.
// An approved rule for the payer and the reason code (posting-setup.ts) comes before all of this.
import type { Adjustment } from './edi837.js';
import { carcText, rootCauseFor, type RootCause } from './reference.js';

export type LineResult = 'paid' | 'underpaid' | 'overpaid' | 'denied' | 'patient_responsibility' | 'zero_pay_encounter' | 'reversed';

export interface PayerDecision {
  /** CLP02 of the claim this line came on (4 denied, 22 reversal). */
  claimStatus: string;
  billed: number;
  paid: number;
  adjustments: Adjustment[];
  remarks: string[];
}

export interface LineMoney { charge: number; expected: number | null; encounterOnly: boolean }

/** What a posting rule can do with a reason code: adjust it off, take it as paid under the case rate, leave it with the member or the next payer, treat it as denied, or ignore it: nothing is posted for it and its amount stays on the balance. */
export type PostingAction = 'contractual' | 'case_rate' | 'member' | 'denial' | 'ignore';

export interface PostingRules { contractualCarcs: string[]; caseRateCarcs: string[]; underpaymentTolerance: number; denialCategoryMap?: Record<string, string>;
  /** What an approved rule says about a reason code of this payer. Null: no rule, the lists above decide. */
  action?: (reason: string) => PostingAction | null;
  /** What a reason code means, from the code table in force on the payment's date. Without it, the list built into the product. */
  meaning?: (reason: string) => string }

export interface LedgerEntry { type: 'payment' | 'adjustment' | 'other_adjustment' | 'patient_responsibility' | 'denial'; amount: number; group: string | null; reason: string | null; text: string | null }

export interface PostingPlan {
  result: LineResult;
  isDenial: boolean;
  entries: LedgerEntry[];
  patientResponsibility: number;
  /** Follow-up a person must do, if any. */
  workItem: { type: 'denial' | 'underpayment' | 'overpayment'; amount: number; codes: string; text: string; rootCause: RootCause; suggestion: string } | null;
}

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const codeOf = (a: Adjustment) => `${a.group}-${a.reason}`;

export function planLine(decision: PayerDecision, line: LineMoney, rules: PostingRules): PostingPlan {
  const { paid } = decision;
  const entries: LedgerEntry[] = [];
  const meaning = rules.meaning ?? carcText;
  const entry = (type: LedgerEntry['type'], a: Adjustment) => entries.push({ type, amount: round2(a.amount), group: a.group, reason: a.reason, text: meaning(a.reason) });
  const ruled = (a: Adjustment) => rules.action?.(a.reason) ?? null;
  // An ignored code says nothing. When it is the only one on a line that was not paid, the line is still a denial: the payer paid nothing.
  const adjustments = decision.adjustments.filter((a) => ruled(a) !== 'ignore');
  const contractual = (a: Adjustment) => { const r = ruled(a); return r ? r === 'contractual' : rules.contractualCarcs.includes(a.reason); };
  const underCaseRate = (a: Adjustment) => { const r = ruled(a); return r ? r === 'case_rate' : rules.caseRateCarcs.includes(a.reason); };
  const denies = (a: Adjustment) => ruled(a) === 'denial';
  // What the payer leaves with the member stays with the member, unless a rule sends that code to the denials.
  const memberOwes = (a: Adjustment) => (a.group === 'PR' && !denies(a)) || ruled(a) === 'member';
  const pr = adjustments.filter(memberOwes);
  const others = adjustments.filter((a) => !memberOwes(a));
  const patientResponsibility = round2(pr.reduce((s, a) => s + a.amount, 0));
  const told = adjustments.length ? adjustments : decision.adjustments; const codes = told.map(codeOf).join(', ');
  const text = told.map((a) => `${codeOf(a)} ${meaning(a.reason)}`).join(' ').slice(0, 250);

  // A reversal takes back an earlier decision: every amount arrives negative and is posted as it is.
  if (decision.claimStatus === '22' || (paid < 0 && adjustments.every((a) => a.amount <= 0))) {
    if (paid !== 0) entries.push({ type: 'payment', amount: round2(paid), group: null, reason: null, text: 'Payment reversed by the payer' });
    for (const a of others) entry(contractual(a) || underCaseRate(a) ? 'adjustment' : 'other_adjustment', a);
    for (const a of pr) entry('patient_responsibility', a);
    return { result: 'reversed', isDenial: false, entries, patientResponsibility, workItem: null };
  }

  if (paid === 0) {
    const caseRate = others.length > 0 && others.every(underCaseRate);
    const nothingExpected = line.charge === 0 || (line.encounterOnly && !(line.expected && line.expected > 0));
    if (caseRate || (nothingExpected && decision.claimStatus !== '4' && others.every((a) => contractual(a) || underCaseRate(a)))) {
      // Reported for the record and paid under a case rate: nothing is owed and nothing went wrong.
      for (const a of others) entry('adjustment', a);
      for (const a of pr) entry('patient_responsibility', a);
      return { result: 'zero_pay_encounter', isDenial: false, entries, patientResponsibility, workItem: null };
    }
    const denying = others.filter((a) => !contractual(a) && a.amount > 0);
    if (decision.claimStatus === '4' || denying.length || !adjustments.length || (others.length > 0 && !pr.length)) {
      for (const a of others) entry('denial', a);
      for (const a of pr) entry('patient_responsibility', a);
      const cause = rootCauseFor(denying.length ? denying : told, rules.denialCategoryMap);
      return {
        result: 'denied', isDenial: true, entries, patientResponsibility,
        workItem: { type: 'denial', amount: round2(line.expected && line.expected > 0 ? line.expected : line.charge), codes, text: text || 'The payer paid nothing and gave no reason.', rootCause: cause.cause, suggestion: cause.suggestion },
      };
    }
    // The payer paid nothing and put the whole amount on the member.
    for (const a of others) entry(contractual(a) || underCaseRate(a) ? 'adjustment' : 'other_adjustment', a);
    for (const a of pr) entry('patient_responsibility', a);
    return {
      result: 'patient_responsibility', isDenial: true, entries, patientResponsibility,
      workItem: { type: 'denial', amount: patientResponsibility, codes, text, rootCause: 'other', suggestion: 'The payer says the member owes this amount. For Medi-Cal services the member cannot be billed: check for another payer to bill, or dispute it. Otherwise bill the next payer or send a statement.' },
    };
  }

  entries.push({ type: 'payment', amount: round2(paid), group: null, reason: null, text: null });
  for (const a of others) entry(denies(a) ? 'denial' : contractual(a) || underCaseRate(a) ? 'adjustment' : 'other_adjustment', a);
  for (const a of pr) entry('patient_responsibility', a);
  // Part of the line is denied by a rule: that part stays owed and goes to the denials, although the payer paid the rest.
  const refused = others.filter((a) => denies(a) && a.amount > 0);
  if (refused.length) {
    const cause = rootCauseFor(refused, rules.denialCategoryMap);
    return { result: 'underpaid', isDenial: true, entries, patientResponsibility, workItem: { type: 'denial', amount: round2(refused.reduce((s, a) => s + a.amount, 0)), codes: refused.map(codeOf).join(', '), text, rootCause: cause.cause, suggestion: cause.suggestion } };
  }
  const expected = line.expected && line.expected > 0 ? line.expected : null;
  if (expected !== null) {
    const received = round2(paid + patientResponsibility);
    if (received < expected - rules.underpaymentTolerance) {
      const short = round2(expected - received);
      const reduced = others.filter((a) => !contractual(a));
      const cause = reduced.length ? rootCauseFor(reduced, rules.denialCategoryMap) : { cause: 'payer_error' as RootCause, suggestion: 'The payer paid less than the contract rate. Compare the payment with the rate on the contract and dispute the difference, or correct the rate if the contract changed.' };
      return { result: 'underpaid', isDenial: false, entries, patientResponsibility, workItem: { type: 'underpayment', amount: short, codes, text: `Paid $${paid.toFixed(2)}; the contract rate gives $${expected.toFixed(2)}. ${text}`.trim().slice(0, 250), rootCause: cause.cause, suggestion: cause.suggestion } };
    }
    if (paid > expected + rules.underpaymentTolerance) {
      return { result: 'overpaid', isDenial: false, entries, patientResponsibility, workItem: { type: 'overpayment', amount: round2(paid - expected), codes, text: `Paid $${paid.toFixed(2)}; the contract rate gives $${expected.toFixed(2)}.`, rootCause: 'payer_error', suggestion: 'The payer paid more than the contract rate. Confirm the rate; if the payment is too high, open an overpayment case so it is returned on time.' } };
    }
  }
  return { result: 'paid', isDenial: false, entries, patientResponsibility, workItem: null };
}

/** Splits a claim-level amount across lines in proportion to their charges; the last line takes the rounding. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!weights.length) return [];
  let left = round2(total);
  return weights.map((w, i) => {
    const share = i === weights.length - 1 ? left : round2(sum > 0 ? (total * w) / sum : total / weights.length);
    left = round2(left - share);
    return share;
  });
}

/** What a posted line does to the charge's balance. */
export function balanceEffect(entries: LedgerEntry[]): { paid: number; adjusted: number } {
  return {
    paid: round2(entries.filter((e) => e.type === 'payment').reduce((s, e) => s + e.amount, 0)),
    adjusted: round2(entries.filter((e) => e.type === 'adjustment' || e.type === 'other_adjustment').reduce((s, e) => s + e.amount, 0)),
  };
}
