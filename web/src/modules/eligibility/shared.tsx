// Words, colours and small pieces shared by the eligibility screens.
import { CheckCircleFilled, ClockCircleFilled, CloseCircleFilled, ExclamationCircleFilled, QuestionCircleFilled } from '@ant-design/icons';
import { Tag } from 'antd';
import type { ReactNode } from 'react';
import type { CheckStatus, CoverageRow } from './types';

interface StatusMeta { label: string; tone: 'success' | 'error' | 'warning' | 'unknown' | 'pending'; color: string; icon: ReactNode; explain: string }

/**
 * The plain answer for each result. Only "inactive" may ever read "Not active": a check the payer
 * refused or did not answer tells us nothing about the member's coverage.
 */
export function statusMeta(status: string | null | undefined): StatusMeta {
  switch (status as CheckStatus) {
    case 'active': return { label: 'Active', tone: 'success', color: 'green', icon: <CheckCircleFilled />, explain: 'The payer says this member is covered on this date.' };
    case 'inactive': return { label: 'Not active', tone: 'error', color: 'red', icon: <CloseCircleFilled />, explain: 'The payer says this member is not covered on this date.' };
    case 'not_found': return { label: 'Member not found', tone: 'warning', color: 'orange', icon: <ExclamationCircleFilled />, explain: 'The payer could not find a member with the details sent.' };
    case 'pending': return { label: 'Checking…', tone: 'pending', color: 'blue', icon: <ClockCircleFilled />, explain: 'Waiting for the payer to answer.' };
    case 'rejected': return { label: 'Could not be confirmed', tone: 'unknown', color: 'gold', icon: <QuestionCircleFilled />, explain: 'The payer refused the question, so nothing is known about coverage.' };
    case 'payer_unavailable': return { label: 'Could not be confirmed', tone: 'unknown', color: 'gold', icon: <QuestionCircleFilled />, explain: 'The payer did not answer, so nothing is known about coverage.' };
    default: return { label: 'Could not be confirmed', tone: 'unknown', color: 'gold', icon: <QuestionCircleFilled />, explain: 'The check did not finish, so nothing is known about coverage.' };
  }
}

/** Short labels for lists, where "Could not be confirmed" needs its reason. */
export function statusShort(status: string | null | undefined): string {
  switch (status) {
    case 'rejected': return 'Not confirmed: payer refused';
    case 'payer_unavailable': return 'Not confirmed: no answer';
    case 'error': return 'Not confirmed: problem';
    case 'unknown': return 'Not confirmed';
    default: return statusMeta(status).label;
  }
}

export function StatusTag({ status, short }: { status: string | null | undefined; short?: boolean }) {
  const meta = statusMeta(status);
  return <Tag color={meta.color} variant="filled" icon={meta.icon}>{short ? meta.label : statusShort(status)}</Tag>;
}

/** The result text stored on a coverage ("Active", "Not active", "Member not found"…). */
export function ResultTextTag({ text }: { text: string | null | undefined }) {
  if (!text) return <Tag variant="filled">Never checked</Tag>;
  const lower = text.toLowerCase();
  const color = lower.startsWith('active') ? 'green' : lower.startsWith('not active') || lower.startsWith('inactive') ? 'red' : 'orange';
  return <Tag color={color} variant="filled">{text}</Tag>;
}

const METHODS: Record<string, string> = {
  simulator: 'Simulator (fictional answer)', stedi: 'Stedi clearinghouse', caqh_core: 'Direct connection to the payer', manual: 'By hand',
  manual_portal: 'By hand, on the payer’s portal', manual_phone: 'By hand, by phone', manual_letter: 'By hand, from a letter', manual_other: 'By hand',
};
export const methodLabel = (method: string | null | undefined) => (method ? METHODS[method] ?? method : 'Not recorded');
export const isManual = (method: string | null | undefined) => Boolean(method?.startsWith('manual'));

const TRANSPORTS: Record<string, string> = {
  simulator: 'Built-in simulator (fictional answers, nothing leaves SupportSync)', stedi: 'Stedi clearinghouse', caqh_core: 'Direct connection to the payer (CAQH CORE real-time)', manual: 'By hand on the payer’s portal',
};
export const transportLabel = (transport: string | null | undefined) => (transport ? TRANSPORTS[transport] ?? transport : 'Not set');

const REASONS: Record<string, string> = { on_demand: 'Run by a person', recheck: 'Checked again', batch: 'Part of a batch', monthly: 'Monthly re-check', manual: 'Recorded by hand' };
export const reasonLabel = (reason: string | null | undefined) => (reason ? REASONS[reason] ?? reason : '');

export const rankLabel = (rank: number | string | null | undefined) => {
  const n = Number(rank);
  return n === 1 ? 'Primary' : n === 2 ? 'Secondary' : n === 3 ? 'Third' : n ? `Billed ${n}th` : 'Order not set';
};

const BATCH_KINDS: Record<string, string> = { members: 'Chosen members', appointments: 'Upcoming appointments', unverified: 'Not checked recently', monthly: 'Monthly re-check' };
export const batchKindLabel = (kind: string) => BATCH_KINDS[kind] ?? kind;
const BATCH_STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: 'Waiting to start', color: 'default' }, running: { label: 'Running', color: 'blue' }, completed: { label: 'Finished', color: 'green' },
  completed_with_problems: { label: 'Finished with problems', color: 'orange' }, cancelled: { label: 'Cancelled', color: 'default' },
};
export function BatchStatusTag({ status }: { status: string }) {
  const meta = BATCH_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={meta.color === 'default' ? undefined : meta.color} variant="filled">{meta.label}</Tag>;
}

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
export const resultIsActive = (text: string | null | undefined) => /^active/i.test(text ?? '');
