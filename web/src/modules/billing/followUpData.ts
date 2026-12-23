// Tabs, filters, log lines and letter text for the denials and follow-up screens.
import { api } from '../../lib/api';
import { formatDate, formatDateTime, agencyDay } from '../../lib/format';
import type { Filter } from '../../lib/types';
import type { Group } from '../documents/merge/model';
import type { Claim, RemitLine, WorkItem } from './types';

export const OPEN_STATUSES = ['open', 'working', 'resubmitted', 'appealed'];
export const CLOSED_STATUSES = ['resolved', 'written_off'];
export const isOpen = (item: Pick<WorkItem, 'status'>) => !CLOSED_STATUSES.includes(item.status);

const open: Filter = { field: 'status', op: 'in', value: OPEN_STATUSES };
const ofType = (type: string): Filter[] => [{ field: 'status', op: 'in', value: ['open', 'working', 'resubmitted'] }, { field: 'type', op: 'eq', value: type }];
export const TABS = ['open', 'rejection', 'denial', 'underpayment', 'no_response', 'appealed', 'closed'] as const;
export type FollowUpTab = (typeof TABS)[number];
/** Rejections (before the payer processed the claim) and denials (after) are separate lists. What waits for the payer's decision stands under Appealed only. */
export const TAB_FILTERS: Record<FollowUpTab, Filter[]> = {
  open: [open], rejection: ofType('rejection'), denial: ofType('denial'), underpayment: ofType('underpayment'), no_response: ofType('no_response'),
  appealed: [{ field: 'status', op: 'eq', value: 'appealed' }], closed: [{ field: 'status', op: 'in', value: CLOSED_STATUSES }],
};
export const inTab = (tab: FollowUpTab, type: string, status: string) => (tab === 'open' ? OPEN_STATUSES.includes(status) : tab === 'appealed' ? status === 'appealed' : tab === 'closed' ? CLOSED_STATUSES.includes(status) : type === tab && ['open', 'working', 'resubmitted'].includes(status));

export const KEYS = ['payer', 'owner', 'reason', 'cause', 'program', 'staff', 'age', 'deadline', 'claim', 'amount'] as const;
export type FilterKey = (typeof KEYS)[number];
export type FollowUpFilters = Partial<Record<FilterKey, string | null>>;
export const AGE_BANDS = [
  { value: '0_30', label: 'Up to 30 days', from: 30, to: 0 }, { value: '31_60', label: '31 to 60 days', from: 60, to: 31 },
  { value: '61_90', label: '61 to 90 days', from: 90, to: 61 }, { value: 'over_90', label: 'Over 90 days', from: null, to: 91 },
];
export const DEADLINES = [
  { value: 'overdue', label: 'Overdue' }, { value: '7', label: 'Due in 7 days' }, { value: '14', label: 'Due in 14 days' }, { value: '30', label: 'Due in 30 days' }, { value: 'none', label: 'No deadline' },
];
const day = (offset: number) => agencyDay().add(offset, 'day').format('YYYY-MM-DD');
/** Every filter but the payer, which can be a whole category (`usePayers().filter`). */
export function toFilters(f: FollowUpFilters): Filter[] {
  const out: Filter[] = []; const eq = (field: string, value?: string | null) => { if (value) out.push({ field, op: 'eq', value }); }; const has = (field: string, value?: string | null) => { if (value) out.push({ field, op: 'contains', value }); };
  eq('claim_id', f.claim); eq('root_cause', f.cause); has('payer_reason_codes', f.reason); has('program_ids', f.program); has('staff_ids', f.staff);
  if (f.owner === 'none') out.push({ field: 'assignee_id', op: 'is_empty' }); else if (f.owner) out.push({ field: 'assignee_id', op: 'in', value: [f.owner] });
  if (Number(f.amount) > 0) out.push({ field: 'amount', op: 'gte', value: Number(f.amount) });
  const band = AGE_BANDS.find((b) => b.value === f.age);
  if (band) { out.push({ field: 'received_on', op: 'lte', value: day(-band.to) }); if (band.from !== null) out.push({ field: 'received_on', op: 'gte', value: day(-band.from) }); }
  if (f.deadline === 'overdue') out.push({ field: 'deadline', op: 'lt', value: day(0) }); else if (f.deadline === 'none') out.push({ field: 'deadline', op: 'is_empty' });
  else if (f.deadline) out.push({ field: 'deadline', op: 'gte', value: day(0) }, { field: 'deadline', op: 'lte', value: day(Number(f.deadline)) });
  return out;
}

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
  { value: 'note', label: 'Note', activity: 'note' }, { value: 'called_payer', label: 'Called the payer', activity: 'call' }, { value: 'portal_check', label: 'Checked payer portal', activity: 'note' },
  { value: 'sent_letter', label: 'Sent letter or form', activity: 'letter' }, { value: 'emailed_payer', label: 'Emailed the payer', activity: 'email' }, { value: 'corrected_claim', label: 'Corrected the claim', activity: 'note' },
  { value: 'asked_team', label: 'Requested fix from care team', activity: 'note' }, { value: 'payer_answer', label: 'Payer response', activity: 'note' },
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

// ----- Letter -----
export type LetterKind = 'appeal' | 'dispute' | 'reconsideration';
export const LETTER_KINDS: Array<{ value: LetterKind; label: string }> = [
  { value: 'appeal', label: 'Appeal' },
  { value: 'dispute', label: 'Payment dispute' },
  { value: 'reconsideration', label: 'Reconsideration' },
];
export interface LetterFacts {
  agencyName: string; agencyAddress: string; agencyPhone: string; agencyNpi: string; senderName: string; senderTitle: string; payerName: string; memberName: string; memberId: string;
  claimNumber: string; payerClaimNumber: string; serviceDates: string; codes: string; billed: string; paid: string; amount: string; reasonCodes: string; reasonText: string; remittanceDate: string; today: string;
}
export const LETTER_FIELDS: Group[] = [
  { key: 'claim', label: 'Claim', fields: [{ path: 'claimNumber', label: 'Number' }, { path: 'payerClaimNumber', label: 'Payer’s claim number' }, { path: 'serviceDates', label: 'Dates of service' }, { path: 'codes', label: 'Service codes' }, { path: 'billed', label: 'Amount billed' }, { path: 'paid', label: 'Amount paid' }, { path: 'amount', label: 'Amount in question' }] },
  { key: 'payer', label: 'Payer', fields: [{ path: 'payerName', label: 'Name' }, { path: 'reasonCodes', label: 'Reason codes' }, { path: 'reasonText', label: 'Reason' }, { path: 'remittanceDate', label: 'Remittance date' }] },
  { key: 'member', label: 'Member', fields: [{ path: 'memberName', label: 'Name' }, { path: 'memberId', label: 'ID' }] },
  { key: 'agency', label: 'Your agency', fields: [{ path: 'agencyName', label: 'Legal name' }, { path: 'agencyNpi', label: 'NPI' }, { path: 'agencyAddress', label: 'Address' }, { path: 'agencyPhone', label: 'Phone' }, { path: 'senderName', label: 'Sender name' }, { path: 'senderTitle', label: 'Sender title' }, { path: 'today', label: 'Today’s date' }] },
];
const FIELD_NAME = new Map(LETTER_FIELDS.flatMap((g) => g.fields.map((x) => [x.path, ['Name', 'ID', 'Number', 'NPI', 'Address', 'Phone', 'Reason', 'Reason codes'].includes(x.label) ? `${g.key === 'agency' ? 'agency' : g.key} ${['ID', 'NPI'].includes(x.label) ? x.label : x.label.toLowerCase()}` : x.label] as const)));
/** What the letter asks for and the records do not have, and what the person still has to write. */
export const lettersGaps = (template: string, facts: LetterFacts) => ({
  empty: [...new Set([...template.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]!))].filter((k) => k in facts && k !== 'senderTitle' && !facts[k as keyof LetterFacts]).map((k) => FIELD_NAME.get(k) ?? k),
  open: [...template.matchAll(/\[[^\]\n]{8,}\]/g)].length,
});
const BODY: Record<LetterKind, string> = {
  appeal: 'We are writing to appeal the denial of the claim below. We have reviewed the claim and the record of the service and believe it should be paid.\n\nReason given: {{reasonCodes}} {{reasonText}}\n\nWhy this decision should be changed:\n[Explain here in your own words. Name each document you are enclosing.]\n\nWe ask that the claim be reprocessed and paid at the contract rate.',
  dispute: 'We are writing to dispute the payment of the claim below. The amount paid is less than the rate in our contract.\n\nAmount billed: {{billed}}\nAmount paid: {{paid}}\nDifference requested: {{amount}}\nReason given: {{reasonCodes}} {{reasonText}}\n\nBasis for this dispute:\n[Name the contract section and rate. Name each document you are enclosing.]\n\nWe ask that the difference be paid.',
  reconsideration: 'We ask that the claim below be processed again.\n\nReason given: {{reasonCodes}} {{reasonText}}\n\nWhat has changed or what we believe was processed in error:\n[Explain here in your own words. Name each document you are enclosing.]',
};
const SUBJECT: Record<LetterKind, string> = { appeal: 'Appeal of claim denial', dispute: 'Provider payment dispute', reconsideration: 'Request to reprocess a claim' };
/** The starting text of a letter, with the names of its fields. A person edits, prints and signs it. */
export const letterTemplate = (kind: LetterKind, body?: string | null) => [
  '{{agencyName}}', '{{agencyAddress}}', '{{agencyPhone}}', '', '{{today}}', '', '{{payerName}}', 'Provider appeals and disputes', '',
  `Re: ${SUBJECT[kind]}`, 'Member: {{memberName}}, ID {{memberId}}', 'Claim number: {{payerClaimNumber}} (our number {{claimNumber}})', 'Dates of service: {{serviceDates}}', 'Services: {{codes}}', 'Billing provider NPI: {{agencyNpi}}', '',
  'To whom it may concern:', '', body?.trim() || BODY[kind], '', 'Enclosed:', '1. Copy of the claim', '2. Copy of the remittance advice dated {{remittanceDate}}', '3. [Other supporting documents]', '',
  'Please contact me at the number above with any questions.', '', 'Sincerely,', '', '', '',
'{{senderName}}', '{{senderTitle}}',
].join('\n');
export const mergeLetter = (template: string, facts: LetterFacts) => template.replace(/\{\{\s*(\w+)[^}]*\}\}/g, (whole, key: string) => (key in facts ? facts[key as keyof LetterFacts] || (key === 'senderTitle' ? '' : `[${FIELD_NAME.get(key) ?? key}: not on file]`) : whole));

export function serviceDates(claim: Claim | undefined, line: RemitLine | undefined): string {
  if (line?.service_date) return formatDate(line.service_date);
  if (!claim?.service_from) return '';
  return claim.service_to && claim.service_to !== claim.service_from ? `${formatDate(claim.service_from)} to ${formatDate(claim.service_to)}` : formatDate(claim.service_from);
}
