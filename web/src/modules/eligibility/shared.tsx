// Words, colors and small pieces shared by the eligibility screens.
import { CheckCircleFilled, ClockCircleFilled, CloseCircleFilled, ExclamationCircleFilled, QuestionCircleFilled } from '@ant-design/icons';
import { formatNumber } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import type { ReactNode } from 'react';
import { Status } from '../../ui/Page';
import { toneOf } from '../../ui/tone';
import type { CheckStatus, CoverageRow } from './types';

interface StatusMeta { label: string; tone: 'success' | 'error' | 'warning' | 'unknown' | 'pending'; color: string; icon: ReactNode; explain: string }

/**
 * The label for each result. Only "inactive" may ever read "Inactive": a check the payer
 * refused or did not answer tells us nothing about the member's coverage.
 */
export function statusMeta(status: string | null | undefined): StatusMeta {
  switch (status as CheckStatus) {
    case 'active': return { label: 'Active', tone: 'success', color: 'green', icon: <CheckCircleFilled />, explain: 'Active coverage on the date of service' };
    case 'inactive': return { label: 'Inactive', tone: 'error', color: 'red', icon: <CloseCircleFilled />, explain: 'No active coverage on the date of service' };
    case 'not_found': return { label: 'Member not found', tone: 'warning', color: 'orange', icon: <ExclamationCircleFilled />, explain: 'Payer could not find the member' };
    case 'pending': return { label: 'Pending', tone: 'pending', color: 'blue', icon: <ClockCircleFilled />, explain: 'Awaiting payer response' };
    case 'rejected': return { label: 'Not confirmed', tone: 'unknown', color: 'gold', icon: <QuestionCircleFilled />, explain: 'Payer rejected the request. Coverage is unknown.' };
    case 'payer_unavailable': return { label: 'Not confirmed', tone: 'unknown', color: 'gold', icon: <QuestionCircleFilled />, explain: 'Payer did not respond. Coverage is unknown.' };
    default: return { label: 'Not confirmed', tone: 'unknown', color: 'gold', icon: <QuestionCircleFilled />, explain: 'The check did not complete. Coverage is unknown.' };
  }
}

export const statusTone = (status: string | null | undefined): 'good' | 'bad' | 'warn' | 'info' => ({ active: 'good', inactive: 'bad', pending: 'info' } as const)[String(status) as 'active'] ?? 'warn';
/** Short labels for lists, where "Unconfirmed" needs its reason. */
export function statusShort(status: string | null | undefined): string {
  switch (status) {
    case 'rejected': return 'Not accepted';
    case 'payer_unavailable': return 'No answer';
    case 'error': return 'Not finished';
    case 'unknown': return 'Not confirmed'; case 'unmatched': return 'Not matched';
    default: return statusMeta(status).label;
  }
}

export function StatusTag({ status, short }: { status: string | null | undefined; short?: boolean }) { return <Status tone={statusTone(status)}>{short ? statusMeta(status).label : statusShort(status)}</Status>; }

/** The result text stored on a coverage ("Active", "Inactive", "Member not found"…). */
export function ResultTextTag({ text }: { text: string | null | undefined }) {
  const lower = (text ?? '').toLowerCase(); return <Status tone={!text ? 'none' : lower.startsWith('active') ? 'good' : /^(not active|inactive)/.test(lower) ? 'bad' : 'warn'}>{text || 'Not checked'}</Status>;
}

const METHODS: Record<string, string> = {
  simulator: 'Simulator', stedi: 'Stedi clearinghouse', caqh_core: 'Direct to payer', manual: 'By hand',
  manual_portal: 'Manual: payer’s website', manual_phone: 'Manual (phone)', manual_letter: 'Manual (letter)', manual_state_line: 'Manual: state phone line', manual_plan_file: 'Manual: plan file', manual_other: 'By hand',
};
export const methodLabel = (method: string | null | undefined) => (method ? METHODS[method] ?? method : 'Not recorded');
export const isManual = (method: string | null | undefined) => Boolean(method?.startsWith('manual'));

const TRANSPORTS: Record<string, string> = {
  simulator: 'Built-in simulator', stedi: 'Stedi clearinghouse', caqh_core: 'Direct to payer (CAQH CORE)', manual: 'Manual (payer portal)',
};
export const transportLabel = (transport: string | null | undefined) => (transport ? TRANSPORTS[transport] ?? transport : 'None');

const REASONS: Record<string, string> = { on_demand: 'Single check', recheck: 'Rechecked', batch: 'Batch check', monthly: 'Monthly run', manual: 'Manual lookup', medicare_number: 'Medicare number lookup' };
export const reasonLabel = (reason: string | null | undefined) => (reason ? REASONS[reason] ?? reason : '');

export const rankLabel = (rank: number | string | null | undefined) => {
  const n = Number(rank);
  return n === 1 ? 'Primary' : n === 2 ? 'Secondary' : n === 3 ? 'Tertiary' : n ? `Rank ${n}` : 'None';
};

const BATCH_KINDS: Record<string, string> = { members: 'Selected members', appointments: 'Upcoming appointments', unverified: 'Unverified coverage', monthly: 'Monthly recheck' };
export const batchKindLabel = (kind: string) => BATCH_KINDS[kind] ?? kind;
const BATCH_STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: 'Queued', color: 'default' }, running: { label: 'Running', color: 'blue' }, completed: { label: 'Completed', color: 'green' },
  built: { label: 'Built, not sent', color: 'default' }, sent: { label: 'Sent to payer', color: 'blue' }, envelope_acknowledged: { label: 'Envelope accepted', color: 'blue' }, format_accepted: { label: 'Format accepted', color: 'blue' },
  partly_answered: { label: 'Partly answered', color: 'blue' }, answer_overdue: { label: 'Answer overdue', color: 'orange' }, rejected_envelope: { label: 'Rejected at envelope', color: 'red' }, rejected: { label: 'Rejected', color: 'red' }, failed: { label: 'Not sent', color: 'red' },
  completed_with_problems: { label: 'Not all checked', color: 'orange' }, cancelled: { label: 'Canceled', color: 'default' },
};
export function BatchStatusTag({ status }: { status: string }) { const m = BATCH_STATUS[status]; return <Status tone={toneOf(m?.color)}>{m?.label ?? status}</Status>; }

/** One segment per line, so a person can read a raw message. */
export const prettyX12 = (text: string | null | undefined) => (text ?? '').replace(/~\s*/g, '~\n').trim();

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Saves rows as a spreadsheet file (CSV) from data already on the screen. */
export function saveCsv(name: string, header: string[], rows: Array<Array<string | number | boolean | null | undefined>>) {
  // A leading =, +, - or @ would be run as a formula by spreadsheet programs.
  const cell = (value: string | number | boolean | null | undefined) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const body = [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`\uFEFF${body}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** Is this coverage in force on the date (active, started, not ended)? */
export const coverageIsCurrent = (coverage: CoverageRow, date: string) =>
  (coverage.status ?? 'active') === 'active' && (!coverage.end_date || !date || coverage.end_date.slice(0, 10) >= date) && (!coverage.effective_date || !date || coverage.effective_date.slice(0, 10) <= date);
/** The server sends people who need an eligibility answer to the Eligibility page. A member's own check stands on their Coverage place, one press from the answer. */
export const checkAddress = (path: string) => { const id = /^\/eligibility\?member=([0-9a-f-]{36})$/.exec(path)?.[1]; return id ? `${memberAddress(id, 'coverage')}&add=check` : path; };
/** Who pays when, in words. */
export const paysWords = (rank: number | string | null | undefined) => ({ 1: 'Pays first', 2: 'Pays second', 3: 'Pays third' } as Record<number, string>)[Number(rank)] ?? 'Order of payment not set';
/** How a coverage is called: its payer, else its plan. */
export const coverageName = (coverage: Pick<CoverageRow, 'payer_name' | 'plan_name'>) => coverage.payer_name ?? coverage.plan_name ?? 'this payer';
export const resultIsActive = (text: string | null | undefined) => /^active/i.test(text ?? '');

/** A number with its noun, right for 1: "1 day", "3 days". */
export const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
