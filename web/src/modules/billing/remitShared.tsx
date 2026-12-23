// Words and small pieces shared by the remittance screens.
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled, MinusCircleOutlined, UndoOutlined } from '@ant-design/icons';
import { Tag, Tooltip } from 'antd';
import type { RemitLine, Remittance } from './types';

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

export const KIND_WORDS: Record<string, string> = {
  ta1: 'Envelope acknowledgment (TA1)', '999': 'File acknowledgment (999)',
  '277ca': 'Claim acknowledgment (277CA)',
};

const round2 = (n: number) => Math.round(n * 100) / 100;
export const sum = (values: Array<number | null | undefined>) => round2(values.reduce<number>((total, v) => total + Number(v ?? 0), 0));
export const isMatched = (line: RemitLine) => Boolean(line.claim_id && line.service_line_id);

/** Where a line stands, in words and color. */
export function lineState(line: RemitLine): { key: 'unmatched' | 'reversed' | 'posted' | 'waiting'; label: string; color?: string } {
  if (!isMatched(line)) return { key: 'unmatched', label: 'Unmatched', color: 'orange' };
  if (line.reversed) return { key: 'reversed', label: 'Reversed' };
  if (line.posted) return { key: 'posted', label: 'Posted', color: 'green' };
  return { key: 'waiting', label: 'Unposted', color: 'blue' };
}
export function LineStateTag({ line }: { line: RemitLine }) {
  const state = lineState(line);
  const icon = state.key === 'posted' ? <CheckCircleFilled /> : state.key === 'unmatched' ? <ExclamationCircleFilled /> : state.key === 'reversed' ? <UndoOutlined /> : <MinusCircleOutlined />;
  return <Tag color={state.color} variant="filled" icon={icon}>{state.label}</Tag>;
}

const RESULTS: Record<string, { label: string; color?: string }> = {
  paid: { label: 'Paid', color: 'green' }, underpaid: { label: 'Underpaid', color: 'orange' }, overpaid: { label: 'Overpaid', color: 'gold' },
  partially_paid: { label: 'Partially paid', color: 'orange' }, denied: { label: 'Denied', color: 'red' }, zero_pay_encounter: { label: 'Zero pay (encounter)', color: 'cyan' },
  patient_responsibility: { label: 'Member responsibility', color: 'orange' }, reversal: { label: 'Reversal', color: 'red' }, reversed: { label: 'Reversal', color: 'red' },
};
/** What the payer decided on a line. Before posting it is read from the amounts. */
export function decision(line: RemitLine): { label: string; color?: string } {
  if (line.is_reversal) return RESULTS.reversal!;
  if (line.result && RESULTS[line.result]) return RESULTS[line.result]!;
  if (line.result) return { label: line.result.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) };
  if (line.is_denial) return RESULTS.denied!;
  const paid = Number(line.paid ?? 0);
  const billed = Number(line.billed ?? 0);
  if (paid === 0 && billed !== 0) return { label: 'Denied', color: 'red' };
  if (paid < billed) return { label: 'Partially paid', color: 'gold' };
  return { label: 'Paid', color: 'green' };
}
export function DecisionTag({ line }: { line: RemitLine }) {
  const d = decision(line);
  return <Tag color={d.color} variant="filled" icon={d.color === 'red' ? <CloseCircleFilled /> : undefined}>{d.label}</Tag>;
}

/** How sure the match to a charge is, in words. */
export function matchWords(line: RemitLine): { label: string; sure: 'high' | 'medium' | 'none'; note: string | null } {
  const note = line.match_note && !/^Posting reversed/i.test(line.match_note) ? line.match_note : null;
  if (!line.claim_id) return { label: 'No claim found', sure: 'none', note };
  if (!line.service_line_id) return { label: 'Claim found · Charge not matched', sure: 'none', note };
  if (note && /^Matched by /i.test(note)) return { label: `${note} (manual)`, sure: 'high', note: null };
  if (line.line_control) return { label: `Matched by charge number ${line.line_control}`, sure: 'high', note };
  return { label: 'Matched by code and date of service', sure: 'medium', note };
}
export function MatchTag({ line }: { line: RemitLine }) {
  const match = matchWords(line);
  const tag = <Tag color={match.sure === 'high' ? 'green' : match.sure === 'medium' ? 'gold' : 'orange'} variant="filled">{match.sure === 'high' ? 'Exact match' : match.sure === 'medium' ? 'Probable match' : 'Unmatched'}</Tag>;
  return (
    <span className="bl-rem-match">
      <Tooltip title={match.sure === 'medium' ? 'Matched by code, modifiers, and date of service. Review before posting.' : undefined}>{tag}</Tooltip>
      <span className="bl-hint">{match.label}{match.note ? ` · ${match.note}` : ''}</span>
    </span>
  );
}

/** Plain words for the provider-level adjustment codes that come up most (PLB segment). */
const PLB_WORDS: Record<string, string> = {
  WO: 'Overpayment recovery', L6: 'Interest', FB: 'Forwarding balance',
  '72': 'Authorized return', CS: 'Adjustment', IR: 'Tax withholding', AH: 'Amount owed to payer',
};
export const plbWords = (reason: string) => PLB_WORDS[reason] ?? 'Provider-level adjustment';

export const METHODS: Record<string, string> = { ACH: 'EFT', CHK: 'Check', NON: 'No payment', FWT: 'Wire transfer', BOP: 'Bank payment' };

export function depositWords(remittance: Remittance): { text: string; tone: 'success' | 'warning' | 'info' } {
  if (remittance.deposit_amount === null || remittance.deposit_amount === undefined) return { text: 'No deposit recorded', tone: 'info' };
  const variance = round2(Number(remittance.deposit_amount) - Number(remittance.total_paid));
  if (variance === 0) {
    return Number(remittance.unposted ?? 0) === 0
      ? { text: 'Reconciled · Fully posted', tone: 'success' }
      : { text: 'Deposit matches payment · Unposted lines remain', tone: 'warning' };
  }
  const amount = Math.abs(variance).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  return { text: variance > 0 ? `Deposit is ${amount} over the remittance` : `Deposit is ${amount} under the remittance`, tone: 'warning' };
}
