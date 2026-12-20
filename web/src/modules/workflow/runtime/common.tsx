// Small pieces shared by the workflow tab on a record, the "Workflow work" page and the step drawer.
import { ClockCircleOutlined, ExclamationCircleOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Tag, Tooltip, Typography } from 'antd';
import type { ReactNode } from 'react';
import { formatDate } from '../../../lib/format';
import { useInvalidateRecords } from '../../../lib/records';
import { SOURCE_LABELS, type DeadlineView, type SourceLabel, type StepStatus, type WorkflowEvent } from '../types';

/** After anything changes on a workflow: reload timelines, work lists, approvals, and the records and tasks they touch. */
export function useWorkflowRefresh() {
  const client = useQueryClient();
  const invalidate = useInvalidateRecords();
  return () => {
    void client.invalidateQueries({ queryKey: ['workflow'] });
    void client.invalidateQueries({ queryKey: ['approvals'] });
    void client.invalidateQueries({ queryKey: ['notifications'] });
    invalidate();
  };
}

export const STATUS: Record<StepStatus, { label: string; color: string }> = {
  not_started: { label: 'Not started', color: 'default' }, available: { label: 'Ready', color: 'blue' }, in_progress: { label: 'In progress', color: 'gold' },
  done: { label: 'Done', color: 'green' }, skipped: { label: 'Skipped', color: 'default' }, blocked: { label: 'Blocked', color: 'red' },
};
export const KIND_LABEL: Record<string, string> = { action: 'Action', decision: 'Decision', document: 'Document', timer: 'Waiting period', milestone: 'Milestone' };
export const COMPLETION_TEXT: Record<string, string> = {
  manual: 'A person checks it off.', auto: 'Nothing: it passes straight through.', record_event: 'It completes when the matching record is added or changed.',
  field_value: 'It completes when a field on the record has the expected value.', form_signed: 'It completes when the form is signed by a person.', timer: 'It completes when its date arrives.',
};
export const PARTY_TEXT: Record<string, string> = { agency: 'Our deadline', plan: 'The plan’s deadline', state: 'The state’s deadline' };
const UNIT_TEXT: Record<string, [string, string]> = { calendar_days: ['calendar day', 'calendar days'], business_days: ['business day', 'business days'], working_days: ['working day', 'working days'], hours: ['hour', 'hours'], weeks: ['week', 'weeks'], months: ['month', 'months'], attempts: ['attempt', 'attempts'] };
export const amountText = (amount: number | null, unit: string) => (amount === null || amount === undefined ? 'No number set' : `${amount} ${UNIT_TEXT[unit]?.[amount === 1 ? 0 : 1] ?? unit}`);

/** Label and value pairs laid out in columns that fold to one on a phone. */
export function Facts({ items }: { items: Array<{ key: string; label: string; children: ReactNode }> }) {
  return <dl className="wf-facts">{items.map((item) => <div key={item.key}><dt>{item.label}</dt><dd>{item.children}</dd></div>)}</dl>;
}

export function StatusTag({ status }: { status: StepStatus }) {
  const s = STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color === 'default' ? undefined : s.color} variant="filled">{s.label}</Tag>;
}

export type LabelDefinitions = Array<{ key: string; description: string }> | Record<string, string> | undefined;
const describe = (defs: LabelDefinitions, key: string) => (Array.isArray(defs) ? defs.find((d) => d.key === key)?.description : defs?.[key]);

/** Where a step or deadline comes from: law, the plan, a SupportSync design choice, or not verified yet. */
export function SourceChips({ labels, definitions }: { labels: SourceLabel[] | undefined; definitions?: LabelDefinitions }) {
  if (!labels?.length) return null;
  return (
    <span className="wf-chips">
      {labels.map((key) => {
        const meta = SOURCE_LABELS[key] ?? { text: key, color: 'default' };
        return <Tooltip key={key} title={describe(definitions, key) ?? meta.text}><Tag color={meta.color === 'default' ? undefined : meta.color} tabIndex={0}>{meta.text}</Tag></Tooltip>;
      })}
    </span>
  );
}

export function NotConfirmedTag() {
  return (
    <Tooltip title="Nobody has confirmed this with the plan or the contract. It is shown as guidance. It is never counted as late.">
      <Tag color="warning" icon={<ExclamationCircleOutlined />} className="wf-not-confirmed" tabIndex={0}>Not confirmed with the plan</Tag>
    </Tooltip>
  );
}

export function countdown(daysLeft: number | null | undefined, overdue?: boolean): { text: string; tone: 'danger' | 'warning' | 'secondary' } | null {
  if (daysLeft === null || daysLeft === undefined) return overdue ? { text: 'Overdue', tone: 'danger' } : null;
  if (daysLeft < 0) return { text: `${-daysLeft} ${daysLeft === -1 ? 'day' : 'days'} overdue`, tone: 'danger' };
  if (daysLeft === 0) return { text: 'Due today', tone: 'warning' };
  if (daysLeft === 1) return { text: 'Due tomorrow', tone: 'warning' };
  return { text: `${daysLeft} days left`, tone: daysLeft <= 3 ? 'warning' : 'secondary' };
}
export const daysBetween = (today: string, date: string) => Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000);

/** The due date of a step. A deadline nobody has confirmed is never shown as a due date. */
export function DueCell({ dueDate, daysLeft, overdue, deadline, compact }: { dueDate: string | null; daysLeft?: number | null; overdue?: boolean; deadline: Partial<DeadlineView> | null; compact?: boolean }) {
  if (deadline && (deadline.display === 'not_confirmed' || deadline.confirmed === false)) {
    return (
      <span className="wf-due">
        <NotConfirmedTag />
        {deadline.date && <Typography.Text type="secondary" className="wf-due-note">Suggested date {formatDate(deadline.date)}. Not a deadline.</Typography.Text>}
        {!compact && deadline.text && <Typography.Text type="secondary" className="wf-due-note">{deadline.text}</Typography.Text>}
      </span>
    );
  }
  if (!dueDate) return <span className="ss-empty">No due date</span>;
  const left = countdown(daysLeft, overdue);
  return (
    <span className="wf-due">
      <span className={overdue ? 'wf-due-date wf-overdue' : 'wf-due-date'}><ClockCircleOutlined /> {formatDate(dueDate)}</span>
      {left && <Tag color={left.tone === 'danger' ? 'error' : left.tone === 'warning' ? 'warning' : undefined} variant="filled">{left.text}</Tag>}
      {deadline?.overridden && <Tooltip title="A supervisor changed this working date. The deadline it comes from did not move."><Tag tabIndex={0}>Date changed</Tag></Tooltip>}
      {deadline?.weekendsOnly && <Typography.Text type="secondary" className="wf-due-note">Weekends only skipped; no holiday list is set.</Typography.Text>}
      {!compact && deadline?.text && <Typography.Text type="secondary" className="wf-due-note">{deadline.text}</Typography.Text>}
    </span>
  );
}

const EVENT_TEXT: Record<string, string> = {
  workflow_started: 'Workflow started', step_available: 'Became ready', step_started: 'Started', step_completed: 'Completed', step_skipped: 'Skipped', step_reopened: 'Reopened', step_reassigned: 'Given to someone else',
  step_blocked: 'Blocked', step_escalated: 'Escalated to the supervisor', due_date_changed: 'Due date changed', phase_started: 'Phase started', phase_completed: 'Phase finished', phase_requested: 'Phase start asked for',
  version_changed: 'Moved to a newer version of the workflow', awaiting_outcome: 'Waiting for an answer', awaiting_evidence: 'Waiting for evidence', actions_run: 'Automatic actions ran', task_failed: 'A task could not be updated',
  task_reopened: 'Task reopened', task_cancelled: 'Task cancelled', stopped_runaway: 'Stopped a loop', workflow_completed: 'Workflow finished', workflow_cancelled: 'Workflow stopped', instance_completed: 'Workflow finished', instance_cancelled: 'Workflow stopped',
};
const VIA_TEXT: Record<string, string> = { task: 'From its task', record: 'From a record', auto: 'Automatically', override: 'By supervisor override', timer: 'When its date arrived', approval: 'From an approval', manual: 'By hand' };
export const eventTitle = (event: WorkflowEvent) => EVENT_TEXT[event.type] ?? event.type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** The details of a history entry in plain words. */
export function eventLines(event: WorkflowEvent, personName: (id: unknown) => string): string[] {
  const d = event.detail ?? {};
  const lines: string[] = [];
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
  if (text(d.outcome)) lines.push(`Answer: ${d.outcome as string}`);
  if (text(d.via) && VIA_TEXT[d.via as string]) lines.push(VIA_TEXT[d.via as string]!);
  if (text(d.to) && event.type === 'step_reassigned') lines.push(`${text(d.from) ? `From ${personName(d.from)} to` : 'To'} ${personName(d.to)}`);
  if (event.type === 'due_date_changed') lines.push(`${text(d.from) ? `From ${formatDate(d.from)} ` : ''}to ${text(d.to) ? formatDate(d.to) : 'no date'}`);
  if (text(d.reason)) lines.push(`Reason: ${d.reason as string}`);
  if (text(d.note)) lines.push(`Note: ${d.note as string}`);
  if (text(d.message)) lines.push(d.message as string);
  if (d.override === true) lines.push('Supervisor override');
  return lines;
}
