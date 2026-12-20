// Words, colours and small pieces shared by the plan data file screens.
import { CheckCircleFilled, ClockCircleOutlined, ExclamationCircleFilled, WarningFilled } from '@ant-design/icons';
import { Alert, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import type { Fix, Problem, ProfileStatus } from './types';

export const errorText = (error: unknown, fallback = 'Something went wrong. Please try again.') => (error instanceof ApiError || error instanceof Error ? error.message : fallback);

const STATUS: Record<string, { label: string; color: string }> = {
  received: { label: 'Received', color: 'default' }, checked: { label: 'Checked, not applied', color: 'blue' }, blocked: { label: 'Could not be read', color: 'red' }, applied: { label: 'Applied', color: 'green' },
  draft: { label: 'Being prepared', color: 'default' }, awaiting_approval: { label: 'Waiting for approval', color: 'gold' }, approved: { label: 'Approved', color: 'blue' }, generated: { label: 'File made, not sent', color: 'cyan' },
  sent: { label: 'Sent', color: 'green' }, acknowledged: { label: 'Plan confirmed receipt', color: 'green' }, replaced: { label: 'Replaced by a corrected file', color: 'default' }, cancelled: { label: 'Cancelled', color: 'default' },
};
export const statusLabel = (status: string) => STATUS[status]?.label ?? status;
export const statusOptions = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
export function StatusTag({ status }: { status: string }) {
  return <Tag color={STATUS[status]?.color ?? 'default'} variant="filled">{statusLabel(status)}</Tag>;
}

export function ProfileTag({ status }: { status: ProfileStatus | null | undefined }) {
  if (status === 'confirmed') return <Tag color="green" variant="filled" icon={<CheckCircleFilled />}>Confirmed by the plan</Tag>;
  if (status === 'reference') return <Tag color="blue" variant="filled">DHCS statewide layout</Tag>;
  return <Tag color="orange" variant="filled" icon={<WarningFilled />}>Not confirmed by the plan</Tag>;
}

/** Shown wherever a file is read or written in a layout the plan has not confirmed. */
export function NotConfirmed({ text, profileId, className }: { text: string; profileId?: string | null; className?: string }) {
  return (
    <Alert
      type="warning" showIcon className={className ?? 'ss-gap-bottom'} title="This plan’s file layout is not confirmed" description={text}
      action={profileId ? <Link to={`/exchange?tab=setup&profile=${profileId}`}>Open the plan’s setup</Link> : undefined}
    />
  );
}

export const DIRECTION: Record<string, string> = { inbound: 'From the plan', outbound: 'To the plan' };
export const period = (from: string | null | undefined, to: string | null | undefined) => (from && to ? `${formatDate(from)} to ${formatDate(to)}` : from ? formatDate(from) : '');
export const bytes = (n: number | null | undefined) => (n === null || n === undefined ? '' : n < 1024 ? `${n} bytes` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function fixLink(fix: Fix | null | undefined): ReactNode {
  if (!fix) return null;
  const to = fix.path ?? (fix.object && fix.id ? `/o/${fix.object}/${fix.id}` : null);
  return to ? <Link to={to} target="_blank" rel="noreferrer">{fix.label}</Link> : null;
}

export function ProblemIcon({ level }: { level: 'error' | 'warning' }) {
  return level === 'error' ? <ExclamationCircleFilled className="exch-icon-error" aria-label="Problem" /> : <WarningFilled className="exch-icon-warning" aria-label="Warning" />;
}

export function ProblemList({ problems, showFix = true }: { problems: Problem[]; showFix?: boolean }) {
  if (!problems.length) return <Typography.Text type="secondary">No problems.</Typography.Text>;
  return (
    <ul className="exch-problems">
      {problems.map((p, i) => (
        <li key={`${p.column}-${p.code}-${i}`} className={`exch-problem exch-problem-${p.level}`}>
          <ProblemIcon level={p.level} />
          <span className="exch-problem-text">
            {p.label && <strong>{p.label}: </strong>}{p.message}
            {showFix && p.fix && <> {fixLink(p.fix)}</>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Sha({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  return <Typography.Text code copyable={{ text: value, tooltips: ['Copy the full fingerprint', 'Copied'] }} className="exch-sha">{value.slice(0, 12)}…</Typography.Text>;
}

export const Waiting = () => <ClockCircleOutlined aria-hidden />;
