// Words and small pieces shared by the remittance screens.
import { Tooltip } from 'antd';
import { Status, type Tone } from '../../ui/Page';
import type { DifferenceKind, RemitLine, Remittance } from './types';

/** What POST /edi/parse returns for an 835 (one entry per payment in the file). */
export interface ParsedService { code: string; modifiers: string[]; charge: number; paid: number; unitsPaid: number | null; serviceDate: string | null; adjustments: Array<{ group: string; reason: string; amount: number }>; lineControl: string | null; allowed: number | null; remarks: string[] }
export interface ParsedClaim {
  patientControlNumber: string; status: string; charge: number; paid: number; patientResponsibility: number; payerClaimNumber: string | null;
  patient: { lastName?: string | null; firstName?: string | null; memberId?: string | null } | null; adjustments: Array<{ group: string; reason: string; amount: number }>; services: ParsedService[]; balanced?: boolean;
}
export interface ParsedRemit {
  setControl: string; payer: { name: string | null; id: string | null }; payee: { name: string | null; npi: string | null };
  payment: { amount: number; creditDebit: string; method: string; date: string | null; trace: string | null };
  claims: ParsedClaim[]; providerAdjustments: Array<{ reason: string; reference: string | null; amount: number }>;
  totals: { claimsPaid: number; providerAdjustments: number; expectedPayment: number }; balanced: boolean; issues: string[];
}

export const KIND_WORDS: Record<string, string> = { ta1: 'an envelope acknowledgment (TA1)', '999': 'a file acknowledgment (999)', '277ca': 'a claim acknowledgment (277CA)', '277': 'a claim status answer (277)' };

const round2 = (n: number) => Math.round(n * 100) / 100;
export const sum = (values: Array<number | null | undefined>) => round2(values.reduce<number>((total, v) => total + Number(v ?? 0), 0));
export const isMatched = (line: RemitLine) => Boolean(line.claim_id && line.service_line_id);
/** The line's money is held as unapplied money: nothing is on a charge. */
export const isHeld = (line: RemitLine) => Boolean(line.reversed) && /^Held/.test(line.match_note ?? '');
export const isWaiting = (line: RemitLine) => isMatched(line) && !line.posted && !line.reversed;
/** The payer's figures leave something open, and nobody said yet what it is. */
export const isOpenDifference = (line: RemitLine) => !line.posted && Math.abs(Number(line.difference ?? 0)) > 0.004 && !line.difference_kind;

export const DIFFERENCES: Array<{ value: DifferenceKind; label: string; note: string }> = [
  { value: 'pending', label: 'Pending', note: 'Stays on the balance. Below the contract rate, it also goes to follow-up.' },
  { value: 'underpayment', label: 'Underpayment', note: 'Goes to follow-up with the payer.' },
  { value: 'posting_error', label: 'Posting error', note: 'The line waits until it is corrected.' },
];

const RESULTS: Record<string, { label: string; tone: Tone }> = {
  paid: { label: 'Paid', tone: 'good' }, underpaid: { label: 'Underpaid', tone: 'warn' }, overpaid: { label: 'Overpaid', tone: 'warn' }, partially_paid: { label: 'Partly paid', tone: 'warn' }, denied: { label: 'Denied', tone: 'bad' },
  zero_pay_encounter: { label: 'Encounter, nothing due', tone: 'none' }, patient_responsibility: { label: 'Member owes', tone: 'warn' }, reversal: { label: 'Taken back', tone: 'bad' }, reversed: { label: 'Taken back', tone: 'bad' },
};
/** The recorded result of a charge, in words. */
export const ResultTag = ({ value }: { value: string }) => { const r = RESULTS[value]; return r ? <Status tone={r.tone}>{r.label}</Status> : <>{value}</>; };
/** What the payer decided on a line. `result` is what posting it would record. */
export function decision(line: RemitLine, result?: string): { label: string; tone: Tone } {
  const known = RESULTS[line.is_reversal ? 'reversal' : line.result ?? result ?? (line.is_denial ? 'denied' : '')]; if (known) return known;
  const paid = Number(line.paid ?? 0); const billed = Number(line.billed ?? 0);
  return paid === 0 && billed !== 0 ? RESULTS.denied! : paid < billed ? RESULTS.partially_paid! : RESULTS.paid!;
}
export const DecisionTag = ({ line, result }: { line: RemitLine; result?: string }) => { const d = decision(line, result); return <Status tone={d.tone}>{d.label}</Status>; };

const said = (line: RemitLine) => (line.match_note && !/^(Posting reversed|Held)/i.test(line.match_note) ? line.match_note : null);
/** Why a line has no charge yet. */
export const whyOpen = (line: RemitLine) => said(line) ?? (line.claim_id ? 'The claim is found, but not the charge.' : 'No claim has this number.');
/** A match in a payer's file that rests on code and date alone needs a look before it is posted. */
export function CheckMatch({ line }: { line: RemitLine }) {
  const note = said(line); if (line.posted || line.line_control || !isMatched(line) || (note && /^Matched by /i.test(note))) return null;
  return <Tooltip title={note ?? 'The payer sent no charge number. It was matched by code, modifiers and date of service.'}><span><Status tone="warn">Check match</Status></span></Tooltip>;
}

/** Plain words for the provider-level adjustment codes that come up most (PLB segment). */
const PLB_WORDS: Record<string, string> = { WO: 'Overpayment taken back', L6: 'Interest', FB: 'Balance carried forward', '72': 'Authorized return', CS: 'Adjustment', IR: 'Tax withheld', AH: 'Amount owed to payer' };
export const plbWords = (reason: string) => PLB_WORDS[reason] ?? 'Adjustment';

export const METHODS: Record<string, string> = { ACH: 'EFT', CHK: 'Check', NON: 'No payment', FWT: 'Wire transfer', BOP: 'Bank payment' };

/** The deposit less the remittance. Null without a deposit. */
export const depositOff = (r: Remittance): number | null => (r.deposit_amount === null || r.deposit_amount === undefined ? null : round2(Number(r.deposit_amount) - Number(r.total_paid)));
