// Reads the two answers a claim file gets before any payment decision:
//   999 (005010X231A1): "your file was readable" or not, per transaction set, with the segment at fault.
//   277CA (005010X214): "this claim was accepted for processing" or rejected, per claim, with status codes.
// Neither says anything about payment.
import { CLAIM_STATUS_CATEGORY } from './data/claim-status-category.js';
import { CLAIM_STATUS } from './data/claim-status.js';
import { comp, dateOf, num, parseX12 } from './x12.js';

// ---------- 999 ----------

const segmentErrors: Record<string, string> = {
  '1': 'The segment is not recognized.', '2': 'The segment was not expected here.', '3': 'A required segment is missing.', '4': 'A loop repeats more times than allowed.',
  '5': 'The segment repeats more times than allowed.', '6': 'The segment does not belong in this kind of file.', '7': 'The segment is out of order.', '8': 'The segment has errors in its values.',
  I4: 'A segment that must not be used is present.', I6: 'A segment that depends on another is missing.', I7: 'A loop repeats fewer times than required.', I8: 'The segment repeats fewer times than required.', I9: 'A segment that must not be used here is present.',
};
const elementErrors: Record<string, string> = {
  '1': 'A required value is missing.', '2': 'A value required in this situation is missing.', '3': 'There are too many values.', '4': 'The value is too short.', '5': 'The value is too long.',
  '6': 'The value has a character that is not allowed.', '7': 'The code is not valid.', '8': 'The date is not valid.', '9': 'The time is not valid.', '10': 'Two values that cannot be used together are both present.',
  '12': 'The value repeats too many times.', '13': 'The value has too many parts.', I6: 'This file type doesn\'t use this code.', I9: 'A value that depends on another is missing.',
  I10: 'A value that must not be used is present.', I11: 'The value repeats too few times.', I12: 'The value does not match the required pattern.', I13: 'A value that must not be used here is present.',
};
const setErrors: Record<string, string> = {
  '1': 'This kind of transaction is not supported.', '2': 'The end of the transaction (SE) is missing.', '3': 'The control numbers at the start and end of the transaction do not match.',
  '4': 'The number of segments does not match the count in SE.', '5': 'One or more segments have errors.', '6': 'The transaction identifier is missing or not valid.', '7': 'The transaction control number is missing or not valid.',
  '18': 'The transaction control number is not unique in the file.', '23': 'The transaction control number is not unique in the group.', I5: 'The implementation rules were not met.', I6: 'The implementation convention is not supported.',
};
const ackWords: Record<string, string> = { A: 'Accepted', E: 'Accepted with errors noted', M: 'Rejected (message authentication failed)', P: 'Partly accepted: at least one transaction was rejected', R: 'Rejected', W: 'Rejected (failed validity tests)', X: 'Rejected (could not be decrypted)' };

export interface Ack999Error {
  segmentId: string;
  /** Position of the segment inside the transaction set, counting ST as 1. */
  position: number;
  loop: string;
  code: string;
  message: string;
  elements: Array<{ position: string; reference: string; code: string; message: string; badValue: string }>;
}
export interface Ack999Set { setId: string; control: string; version: string; status: string; accepted: boolean; statusText: string; reasons: string[]; errors: Ack999Error[] }
export interface Ack999 { functionalId: string; groupControl: string; version: string; groupStatus: string; groupAccepted: boolean; groupStatusText: string; included: number; received: number; acceptedCount: number; sets: Ack999Set[] }

export function parse999(text: string): Ack999[] {
  const parsed = parseX12(text);
  const out: Ack999[] = [];
  for (const set of parsed.sets) {
    if (set.id !== '999') continue;
    let ack: Ack999 | null = null;
    let current: Ack999Set | null = null;
    let error: Ack999Error | null = null;
    for (const s of set.segments) {
      if (s.id === 'AK1') {
        ack = { functionalId: s.el[1] ?? '', groupControl: s.el[2] ?? '', version: s.el[3] ?? '', groupStatus: '', groupAccepted: false, groupStatusText: '', included: 0, received: 0, acceptedCount: 0, sets: [] };
        out.push(ack);
      } else if (s.id === 'AK2' && ack) {
        current = { setId: s.el[1] ?? '', control: s.el[2] ?? '', version: s.el[3] ?? '', status: '', accepted: false, statusText: '', reasons: [], errors: [] };
        error = null;
        ack.sets.push(current);
      } else if (s.id === 'IK3' && current) {
        error = { segmentId: s.el[1] ?? '', position: num(s.el[2]), loop: s.el[3] ?? '', code: s.el[4] ?? '', message: segmentErrors[s.el[4] ?? ''] ?? 'The segment has an error.', elements: [] };
        current.errors.push(error);
      } else if (s.id === 'IK4' && error) {
        const position = comp(s.el[1], parsed.delimiters);
        error.elements.push({ position: position.filter(Boolean).join('-'), reference: s.el[2] ?? '', code: s.el[3] ?? '', message: elementErrors[s.el[3] ?? ''] ?? 'The value has an error.', badValue: s.el[4] ?? '' });
      } else if (s.id === 'IK5' && current) {
        current.status = s.el[1] ?? '';
        current.accepted = current.status === 'A' || current.status === 'E';
        current.statusText = ackWords[current.status] ?? current.status;
        current.reasons = s.el.slice(2).filter(Boolean).map((code) => setErrors[code] ?? `Error code ${code}.`);
        current = null; error = null;
      } else if (s.id === 'AK9' && ack) {
        ack.groupStatus = s.el[1] ?? '';
        ack.groupAccepted = ['A', 'E'].includes(ack.groupStatus);
        ack.groupStatusText = ackWords[ack.groupStatus] ?? ack.groupStatus;
        ack.included = num(s.el[2]); ack.received = num(s.el[3]); ack.acceptedCount = num(s.el[4]);
      }
    }
  }
  if (!out.length) throw new Error('No acknowledgment (999) was found in this file.');
  return out;
}

/** One sentence per problem, for people who do not read EDI. */
export const describe999Error = (e: Ack999Error) =>
  [`${e.segmentId} segment${e.position ? ` (number ${e.position} in the claim)` : ''}: ${e.message}`, ...e.elements.map((x) => `Value ${x.position}${x.badValue ? ` “${x.badValue}”` : ''}: ${x.message}`)].join(' ');

// ---------- 277CA ----------

export interface ClaimStatusEntry {
  category: string;
  status: string;
  entity: string;
  /** What the codes mean, in the code list's words. */
  categoryText: string;
  statusText: string;
  date: string | null;
  /** WQ accepted, U rejected. */
  action: string;
  amount: number | null;
  message: string;
}
export interface Ack277Claim {
  /** Our claim number (the value sent in CLM01). */
  claimNumber: string;
  accepted: boolean;
  payerClaimNumber: string | null;
  clearinghouseTrace: string | null;
  billType: string | null;
  patient: { lastName: string; firstName: string; memberId: string };
  serviceFrom: string | null;
  statuses: ClaimStatusEntry[];
  lines: Array<{ code: string; charge: number; lineControl: string | null; serviceDate: string | null; statuses: ClaimStatusEntry[] }>;
  /** From a 277 status response: amount paid, adjudication date, check or EFT date and number. */
  paid?: number | null; adjudicatedOn?: string | null; checkDate?: string | null; checkNumber?: string | null;
  /** Plain-language summary of the decision. */
  summary: string;
}
export interface Ack277 {
  setControl: string;
  /** Who sent the acknowledgment: the payer itself (NM1*PR) or a clearinghouse passing the file on (NM1*AY), BILL-155. */
  source: { name: string; id: string; kind: 'payer' | 'clearinghouse' };
  receiver: { name: string; id: string };
  /** The control number of the file this answers (our BHT03 batch reference), when given. */
  batchReference: string | null;
  receiptDate: string | null;
  fileStatuses: ClaimStatusEntry[];
  providerStatuses: ClaimStatusEntry[];
  claims: Ack277Claim[];
}

const rejectedCategories = new Set(['A3', 'A4', 'A6', 'A7', 'A8']);
/** HL levels that carry a claim: PT in a 277CA (X214); 22 subscriber and 23 dependent in a 277 status response (X212). */
const PATIENT_LEVELS = new Set(['PT', '22', '23']);
export const entityWords: Record<string, string> = { '41': 'submitter', '40': 'receiver', '85': 'billing provider', '82': 'rendering provider', IL: 'subscriber', QC: 'patient', PR: 'payer', '77': 'service location', DN: 'referring provider', '87': 'pay-to provider', '1P': 'provider' };

function readStc(el: string[], component: string): ClaimStatusEntry[] {
  const out: ClaimStatusEntry[] = [];
  for (const index of [1, 10, 11]) {
    const raw = el[index];
    if (!raw) continue;
    const [category = '', status = '', entity = ''] = raw.split(component);
    const categoryText = (CLAIM_STATUS_CATEGORY[category] ?? `Status category ${category}`).replace(/^[^-]+-/, '').trim();
    const statusText = CLAIM_STATUS[status] ?? `Status code ${status}`;
    out.push({
      category, status, entity, categoryText, statusText, date: dateOf(el[2]), action: el[3] ?? '', amount: el[4] ? num(el[4]) : null,
      message: `${statusText}${entity ? ` (${entityWords[entity] ?? `entity ${entity}`})` : ''}${el[12] && index === 1 ? ` ${el[12]}` : ''}`,
    });
  }
  return out;
}

export const statusRejects = (s: ClaimStatusEntry) => rejectedCategories.has(s.category) || s.action === 'U';

export function parse277CA(text: string): Ack277[] {
  const parsed = parseX12(text);
  const c = parsed.delimiters.component;
  const out: Ack277[] = [];
  for (const set of parsed.sets) {
    if (set.id !== '277') continue;
    const ack: Ack277 = { setControl: set.control, source: { name: '', id: '', kind: 'payer' }, receiver: { name: '', id: '' }, batchReference: null, receiptDate: null, fileStatuses: [], providerStatuses: [], claims: [] };
    let level = '';
    let claim: Ack277Claim | null = null;
    let line: Ack277Claim['lines'][number] | null = null;
    let patient = { lastName: '', firstName: '', memberId: '' };
    for (const s of set.segments) {
      switch (s.id) {
        case 'HL':
          level = s.el[3] ?? '';
          claim = null; line = null;
          if (PATIENT_LEVELS.has(level)) patient = { lastName: '', firstName: '', memberId: '' };
          break;
        case 'NM1':
          if (level === '20' && s.el[1] === 'PR') ack.source = { name: s.el[3] ?? '', id: s.el[9] ?? '', kind: 'payer' };
          else if (level === '20' && s.el[1] === 'AY') ack.source = { name: s.el[3] ?? '', id: s.el[9] ?? '', kind: 'clearinghouse' };
          else if (level === '20' && !ack.source.name) ack.source = { name: s.el[3] ?? '', id: s.el[9] ?? '', kind: 'payer' };
          else if (level === '21') ack.receiver = { name: s.el[3] ?? '', id: s.el[9] ?? '' };
          else if (PATIENT_LEVELS.has(level) && (s.el[1] === 'QC' || s.el[1] === 'IL')) patient = { lastName: s.el[3] ?? '', firstName: s.el[4] ?? '', memberId: s.el[9] ?? '' };
          break;
        case 'TRN':
          if (level === '21' && s.el[1] === '2') ack.batchReference = s.el[2] ?? null;
          else if (PATIENT_LEVELS.has(level) && s.el[1] === '2') {
            claim = { claimNumber: s.el[2] ?? '', accepted: true, payerClaimNumber: null, clearinghouseTrace: null, billType: null, patient, serviceFrom: null, statuses: [], lines: [], summary: '' };
            line = null;
            ack.claims.push(claim);
          }
          break;
        case 'DTP':
          if (level === '20' && s.el[1] === '050') ack.receiptDate = dateOf(s.el[3]);
          else if (line && s.el[1] === '472') line.serviceDate = dateOf((s.el[3] ?? '').slice(0, 8));
          else if (claim && s.el[1] === '472') claim.serviceFrom = dateOf((s.el[3] ?? '').slice(0, 8));
          break;
        case 'STC': {
          const entries = readStc(s.el, c);
          if (line) line.statuses.push(...entries);
          else if (claim) {
            claim.statuses.push(...entries);
            if (s.el[5]) claim.paid = num(s.el[5]);
            if (s.el[6]) claim.adjudicatedOn = dateOf(s.el[6]);
            if (s.el[8]) claim.checkDate = dateOf(s.el[8]);
            if (s.el[9]) claim.checkNumber = s.el[9] ?? null;
          }
          else if (level === '19') ack.providerStatuses.push(...entries);
          else ack.fileStatuses.push(...entries);
          break;
        }
        case 'REF':
          if (line && s.el[1] === 'FJ') line.lineControl = s.el[2] ?? null;
          else if (claim && !line) {
            if (s.el[1] === '1K') claim.payerClaimNumber = s.el[2] ?? null;
            if (s.el[1] === 'D9') claim.clearinghouseTrace = s.el[2] ?? null;
            if (s.el[1] === 'BLT') claim.billType = s.el[2] ?? null;
          }
          break;
        case 'SVC':
          if (claim) { line = { code: (s.el[1] ?? '').split(c)[1] ?? '', charge: num(s.el[2]), lineControl: null, serviceDate: null, statuses: [] }; claim.lines.push(line); }
          break;
        default: break;
      }
    }
    for (const cl of ack.claims) {
      const all = [...cl.statuses, ...cl.lines.flatMap((l) => l.statuses)];
      cl.accepted = all.length > 0 && !all.some(statusRejects);
      const reasons = all.filter(statusRejects).map((x) => `${x.categoryText} ${x.message}`.trim());
      cl.summary = cl.accepted
        ? `Accepted for processing${cl.payerClaimNumber ? ` (payer’s claim number ${cl.payerClaimNumber})` : ''}. This is not a payment decision.`
        : all.length ? `Rejected before processing: ${[...new Set(reasons)].join(' ') || 'no reason was given.'}` : 'Unclear: the claim is named without a status.';
    }
    out.push(ack);
  }
  if (!out.length) throw new Error('No claim acknowledgment (277CA) was found in this file.');
  return out;
}
