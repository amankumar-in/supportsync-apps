// Words, filters and letter text for the denials and follow-up screens.
import dayjs from 'dayjs';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import type { Filter } from '../../lib/types';
import type { Claim, RemitLine, WorkItem } from './types';

export const OPEN_STATUSES = ['open', 'working', 'resubmitted', 'appealed'];
export const CLOSED_STATUSES = ['resolved', 'written_off'];
export const isOpen = (item: Pick<WorkItem, 'status'>) => !CLOSED_STATUSES.includes(item.status);

export interface TabDef { key: string; label: string; about: string; filters: Filter[]; counts: (type: string, status: string) => boolean }
const open: Filter = { field: 'status', op: 'in', value: OPEN_STATUSES };
const ofType = (type: string): Filter => ({ field: 'type', op: 'eq', value: type });
/** Rejections (before the payer processed the claim) and denials (after) are separate lists and separate counts. */
export const TABS: TabDef[] = [
  { key: 'open', label: 'All open', about: 'Everything that still needs work, soonest deadline first.', filters: [open], counts: (_t, s) => OPEN_STATUSES.includes(s) },
  { key: 'rejection', label: 'Rejections', about: 'Claims turned back before the payer processed them. Fix the claim and send the same claim again.', filters: [open, ofType('rejection')], counts: (t, s) => t === 'rejection' && OPEN_STATUSES.includes(s) },
  { key: 'denial', label: 'Denials', about: 'Lines the payer processed and decided not to pay. Correct, appeal or ask for a write-off.', filters: [open, ofType('denial')], counts: (t, s) => t === 'denial' && OPEN_STATUSES.includes(s) },
  { key: 'underpayment', label: 'Underpayments', about: 'Lines paid below the rate on your contract.', filters: [open, ofType('underpayment')], counts: (t, s) => t === 'underpayment' && OPEN_STATUSES.includes(s) },
  { key: 'overpayment', label: 'Overpayments', about: 'Lines paid above the rate on your contract. Money that must go back is tracked under “Overpayment cases”.', filters: [open, ofType('overpayment')], counts: (t, s) => t === 'overpayment' && OPEN_STATUSES.includes(s) },
  { key: 'no_response', label: 'No response', about: 'Claims the payer has not answered in the expected time.', filters: [open, ofType('no_response')], counts: (t, s) => t === 'no_response' && OPEN_STATUSES.includes(s) },
  { key: 'appealed', label: 'Appealed or disputed', about: 'Items waiting for the payer’s decision on an appeal or dispute.', filters: [{ field: 'status', op: 'eq', value: 'appealed' }], counts: (_t, s) => s === 'appealed' },
  { key: 'resolved', label: 'Resolved', about: 'Finished items, kept for the record.', filters: [{ field: 'status', op: 'in', value: CLOSED_STATUSES }], counts: (_t, s) => CLOSED_STATUSES.includes(s) },
];
export const tabOf = (key: string | null) => TABS.find((t) => t.key === key) ?? TABS[0]!;

export interface WorklistFilters { q?: string; payer?: string; reason?: string; rootCause?: string; owner?: 'me' | 'none' | string; age?: string; deadline?: string }
export const AGE_BANDS = [
  { value: '0_30', label: '0 to 30 days old', from: 30, to: 0 }, { value: '31_60', label: '31 to 60 days old', from: 60, to: 31 },
  { value: '61_90', label: '61 to 90 days old', from: 90, to: 61 }, { value: 'over_90', label: 'Over 90 days old', from: null, to: 91 },
];
export const DEADLINES = [
  { value: 'overdue', label: 'Deadline passed' }, { value: '7', label: 'Due in 7 days' }, { value: '14', label: 'Due in 14 days' }, { value: '30', label: 'Due in 30 days' }, { value: 'none', label: 'No deadline entered' },
];
const day = (offset: number) => dayjs().add(offset, 'day').format('YYYY-MM-DD');
export function toFilters(f: WorklistFilters): Filter[] {
  const out: Filter[] = [];
  if (f.payer) out.push({ field: 'payer_id', op: 'eq', value: f.payer });
  if (f.reason?.trim()) out.push({ field: 'payer_reason_codes', op: 'contains', value: f.reason.trim() });
  if (f.rootCause) out.push({ field: 'root_cause', op: 'eq', value: f.rootCause });
  if (f.owner === 'none') out.push({ field: 'assignee_id', op: 'is_empty' });
  else if (f.owner) out.push({ field: 'assignee_id', op: 'in', value: [f.owner] });
  const band = AGE_BANDS.find((b) => b.value === f.age);
  if (band) {
    out.push({ field: 'received_on', op: 'lte', value: day(-band.to) });
    if (band.from !== null) out.push({ field: 'received_on', op: 'gte', value: day(-band.from) });
  }
  if (f.deadline === 'overdue') out.push({ field: 'deadline', op: 'lt', value: day(0) });
  else if (f.deadline === 'none') out.push({ field: 'deadline', op: 'is_empty' });
  else if (f.deadline) out.push({ field: 'deadline', op: 'gte', value: day(0) }, { field: 'deadline', op: 'lte', value: day(Number(f.deadline)) });
  return out;
}
export const hasFilters = (f: WorklistFilters) => Object.values(f).some((v) => v !== undefined && v !== '');

// ----- Payer reason codes -----
export interface CodeRef { list: 'carc' | 'rarc' | 'claim-status' | 'claim-status-category'; code: string; shown: string; kind: string }
/** Splits "CO-197 | N54" or "A7:164:IL" into codes that can be looked up in the national lists. */
export function parseReasonCodes(text: string | null | undefined): CodeRef[] {
  const out: CodeRef[] = [];
  for (const token of String(text ?? '').split(/[|,;\s]+/).map((t) => t.trim()).filter(Boolean)) {
    const carc = /^(CO|PR|OA|PI|CR)-([A-Z]?\d+)$/i.exec(token);
    if (carc) { out.push({ list: 'carc', code: carc[2]!.toUpperCase(), shown: token.toUpperCase(), kind: 'Reason code' }); continue; }
    if (/^[A-Z]\d{1,2}:/i.test(token)) {
      const [category, status] = token.split(':');
      if (category) out.push({ list: 'claim-status-category', code: category.toUpperCase(), shown: category.toUpperCase(), kind: 'Status category' });
      if (status) out.push({ list: 'claim-status', code: status, shown: status, kind: 'Status code' });
      continue;
    }
    if (/^(M|MA|N)\d+$/i.test(token)) { out.push({ list: 'rarc', code: token.toUpperCase(), shown: token.toUpperCase(), kind: 'Remark code' }); continue; }
    if (/^\d+$/.test(token)) out.push({ list: 'carc', code: token, shown: token, kind: 'Reason code' });
  }
  return out.filter((c, i) => out.findIndex((o) => o.list === c.list && o.code === c.code) === i);
}

// ----- Work log -----
/** What a person did, for the log. Agencies see these as plain choices; the label is written into the log line. */
export const ACTIONS = [
  { value: 'note', label: 'Note', activity: 'note' }, { value: 'called_payer', label: 'Called the payer', activity: 'call' }, { value: 'portal_check', label: 'Checked the payer’s portal', activity: 'note' },
  { value: 'sent_letter', label: 'Sent a letter or form', activity: 'letter' }, { value: 'emailed_payer', label: 'Emailed the payer', activity: 'email' }, { value: 'corrected_claim', label: 'Corrected the claim', activity: 'note' },
  { value: 'asked_team', label: 'Asked the care team for a fix', activity: 'note' }, { value: 'payer_answer', label: 'Answer from the payer', activity: 'note' },
] as const;
export const logLine = (who: string, what: string, text: string) => `[${formatDateTime(new Date().toISOString())} · ${who} · ${what}] ${text.trim()}`;
export const appendLog = (existing: string | null | undefined, line: string) => (existing?.trim() ? `${existing.trim()}\n${line}` : line);
export interface LogEntry { when: string; who: string; what: string; text: string }
export function parseLog(text: string | null | undefined): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const line of String(text ?? '').split('\n')) {
    const match = /^\[(.+?) · (.+?) · (.+?)\] ?(.*)$/.exec(line);
    if (match) entries.push({ when: match[1]!, who: match[2]!, what: match[3]!, text: match[4] ?? '' });
    else if (entries.length && line.trim()) entries[entries.length - 1]!.text += `\n${line}`;
    else if (line.trim()) entries.push({ when: '', who: '', what: 'Note', text: line });
  }
  return entries.reverse();
}

export const patchItem = (id: string, values: Record<string, unknown>) => api<WorkItem>(`/api/o/work_item/${id}`, { method: 'PATCH', json: values });
/** Adds a line to the item's log and, where the person may, to the record's activity timeline. */
export async function logAction(item: WorkItem, who: string, action: string, text: string, extra: Record<string, unknown> = {}) {
  const meta = ACTIONS.find((a) => a.value === action);
  const what = meta?.label ?? action;
  const fresh = await api<WorkItem>(`/api/o/work_item/${item.id}`);
  const saved = await patchItem(item.id, { action_taken: appendLog(fresh.action_taken, logLine(who, what, text)), ...(fresh.status === 'open' && !('status' in extra) ? { status: 'working' } : {}), ...extra });
  await api(`/api/o/work_item/${item.id}/activity`, { json: { type: meta?.activity ?? 'note', subject: what, body: text.trim() } }).catch(() => undefined);
  return saved;
}

export const OUTCOMES = ['Paid', 'Partially paid', 'Denial upheld, write-off approved', 'Withdrawn', 'Corrected and accepted', 'Money returned to the payer', 'No action needed'];

// ----- Letter -----
export type LetterKind = 'appeal' | 'dispute' | 'reconsideration';
export const LETTER_KINDS: Array<{ value: LetterKind; label: string; about: string }> = [
  { value: 'appeal', label: 'Appeal of a denial', about: 'Asks the payer to overturn a decision not to pay.' },
  { value: 'dispute', label: 'Payment dispute', about: 'Says the payer paid less than the contract rate and asks for the difference.' },
  { value: 'reconsideration', label: 'Request to reprocess', about: 'Asks the payer to process the claim again after a correction or a payer error.' },
];
export interface LetterFacts {
  agencyName: string; agencyAddress: string; agencyPhone: string; agencyNpi: string; senderName: string; senderTitle: string; payerName: string; memberName: string; memberId: string;
  claimNumber: string; payerClaimNumber: string; serviceDates: string; codes: string; billed: string; paid: string; amount: string; reasonCodes: string; reasonText: string; remittanceDate: string; today: string;
}
export const MERGE_FIELDS: Array<{ key: keyof LetterFacts; label: string }> = [
  { key: 'today', label: 'Today’s date' }, { key: 'payerName', label: 'Payer' }, { key: 'memberName', label: 'Member name' }, { key: 'memberId', label: 'Member ID' }, { key: 'claimNumber', label: 'Our claim number' },
  { key: 'payerClaimNumber', label: 'Payer’s claim number' }, { key: 'serviceDates', label: 'Dates of service' }, { key: 'codes', label: 'Service codes' }, { key: 'billed', label: 'Amount billed' }, { key: 'paid', label: 'Amount paid' },
  { key: 'amount', label: 'Amount in question' }, { key: 'reasonCodes', label: 'Payer’s reason codes' }, { key: 'reasonText', label: 'Payer’s reason' }, { key: 'remittanceDate', label: 'Remittance date' },
  { key: 'agencyName', label: 'Agency legal name' }, { key: 'agencyNpi', label: 'Agency NPI' }, { key: 'agencyAddress', label: 'Agency address' }, { key: 'agencyPhone', label: 'Agency phone' }, { key: 'senderName', label: 'Your name' }, { key: 'senderTitle', label: 'Your title' },
];
const BODY: Record<LetterKind, string> = {
  appeal: 'We are writing to appeal the denial of the claim below. We have reviewed the claim and the record of the service and believe it should be paid.\n\nReason given: {{reasonCodes}} {{reasonText}}\n\nWhy this decision should be changed:\n[Explain here in your own words. Name each document you are enclosing.]\n\nWe ask that the claim be reprocessed and paid at the contract rate.',
  dispute: 'We are writing to dispute the payment of the claim below. The amount paid is less than the rate in our contract.\n\nAmount billed: {{billed}}\nAmount paid: {{paid}}\nDifference requested: {{amount}}\nReason given: {{reasonCodes}} {{reasonText}}\n\nBasis for this dispute:\n[Name the contract section and rate. Name each document you are enclosing.]\n\nWe ask that the difference be paid.',
  reconsideration: 'We ask that the claim below be processed again.\n\nReason given: {{reasonCodes}} {{reasonText}}\n\nWhat has changed or what we believe was processed in error:\n[Explain here in your own words. Name each document you are enclosing.]',
};
const SUBJECT: Record<LetterKind, string> = { appeal: 'Appeal of claim denial', dispute: 'Provider payment dispute', reconsideration: 'Request to reprocess a claim' };
/** The starting text of a letter, with merge fields in double braces. A person edits, prints and signs it. */
export const letterTemplate = (kind: LetterKind) => [
  '{{agencyName}}', '{{agencyAddress}}', '{{agencyPhone}}', '', '{{today}}', '', '{{payerName}}', 'Provider appeals and disputes', '',
  `Re: ${SUBJECT[kind]}`, 'Member: {{memberName}}, ID {{memberId}}', 'Claim number: {{payerClaimNumber}} (our number {{claimNumber}})', 'Dates of service: {{serviceDates}}', 'Services: {{codes}}', 'Billing provider NPI: {{agencyNpi}}', '',
  'To whom it may concern:', '', BODY[kind], '', 'Enclosed:', '1. Copy of the claim', '2. Copy of the remittance advice dated {{remittanceDate}}', '3. [Other supporting documents]', '',
  'Please contact me at the number above with any questions.', '', 'Sincerely,', '', '', '______________________________ (signature)', '{{senderName}}', '{{senderTitle}}',
].join('\n');
export const mergeLetter = (template: string, facts: LetterFacts) => template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (key in facts ? facts[key as keyof LetterFacts] || `[${MERGE_FIELDS.find((f) => f.key === key)?.label ?? key}: not on file]` : whole));

export function serviceDates(claim: Claim | undefined, line: RemitLine | undefined): string {
  if (line?.service_date) return formatDate(line.service_date);
  if (!claim?.service_from) return '';
  return claim.service_to && claim.service_to !== claim.service_from ? `${formatDate(claim.service_from)} to ${formatDate(claim.service_to)}` : formatDate(claim.service_from);
}
