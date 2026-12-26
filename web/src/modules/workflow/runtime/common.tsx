// Small pieces shared by the workflow on a record and the step panel: the state of a step, its date, and what happened to it.
import { useQueryClient } from '@tanstack/react-query';
import { count, formatDate, formatDateTime } from '../../../lib/format';
import { useInvalidateRecords } from '../../../lib/records';
import { useMeta } from '../../../lib/meta';
import { Status } from '../../../ui/Page';
import { SOURCE_LABELS, type SourceLabel, type StepStatus, type StepView, type WorkflowEvent } from '../types';

/** After anything changes on a workflow: reload timelines, work lists, approvals, and the records and tasks they touch. */
export function useWorkflowRefresh() {
  const client = useQueryClient(); const invalidate = useInvalidateRecords();
  return () => { for (const key of ['workflow', 'approvals', 'notifications']) void client.invalidateQueries({ queryKey: [key] }); invalidate(); };
}

export const STATUS: Record<StepStatus, { label: string; tone: 'none' | 'info' | 'good' | 'bad' }> = {
  not_started: { label: 'Not started', tone: 'none' }, available: { label: 'Ready', tone: 'info' }, in_progress: { label: 'In progress', tone: 'info' },
  done: { label: 'Done', tone: 'good' }, skipped: { label: 'Skipped', tone: 'none' }, blocked: { label: 'Blocked', tone: 'bad' },
};
export const StepState = ({ status }: { status: StepStatus }) => <Status tone={STATUS[status].tone}>{STATUS[status].label}</Status>;
export const isOpen = (step: Pick<StepView, 'status'>) => ['available', 'in_progress', 'blocked'].includes(step.status);
export const sourceWords = (labels: SourceLabel[]) => [...new Set(labels.filter((l) => l !== 'TV').map((l) => SOURCE_LABELS[l]?.text).filter(Boolean))].join(', ') || 'Not known';
export const daysBetween = (today: string, date: string) => Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000);

type Dated = Pick<StepView, 'dueDate' | 'target' | 'deadline' | 'daysLeft' | 'overdue'> & Partial<Pick<StepView, 'dueAt'>>;
/** The date of a step. A deadline nobody has confirmed is never shown as a due date. */
export function Due({ step }: { step: Dated }) {
  const { deadline } = step;
  if (deadline && (deadline.display === 'not_confirmed' || !deadline.confirmed)) return <span className="l-nowrap">{deadline.date && <>Suggested {formatDate(deadline.date)} </>}<Status tone="warn">Not confirmed</Status></span>;
  const date = step.dueDate ?? step.target?.date; if (!date) return <span className="l-quiet l-plain">None</span>;
  const left = step.dueDate ? step.daysLeft : step.target!.daysLeft; const late = step.dueDate ? step.overdue : step.target!.overdue;
  // Another organization's deadline is named as theirs, and passing it is not this person running late.
  const theirs = step.dueDate && deadline?.party && deadline.party !== 'agency' ? (deadline.party === 'plan' ? 'Plan’s deadline' : 'State’s deadline') : null;
  return <span className="l-nowrap">{step.dueDate && step.dueAt ? formatDateTime(step.dueAt) : formatDate(date)} {theirs ? <Status tone={left !== null && left !== undefined && left < 0 ? 'warn' : 'none'}>{left !== null && left !== undefined && left < 0 ? `${theirs} passed` : theirs}</Status> : late ? <Status tone="bad">{left && left < 0 ? `${count(-left, 'day')} overdue` : 'Overdue'}</Status> : left === 0 ? <Status tone="warn">Today</Status> : deadline?.state === 'at_risk' ? <Status tone="warn">At risk</Status> : left === 1 ? <Status tone="warn">Tomorrow</Status> : null}</span>;
}

const EVENTS: Record<string, string> = {
  workflow_started: 'Workflow started', step_available: 'Ready', step_started: 'Started', step_completed: 'Completed', step_skipped: 'Skipped', step_reopened: 'Reopened', step_reassigned: 'Given to someone else',
  step_blocked: 'Blocked', step_escalated: 'Supervisor told', deadline_moved: 'Deadline moved by the holiday calendar', due_date_changed: 'Due date changed', deadline_replaced: 'Deadline replaced after a date was corrected', phase_started: 'Phase started', phase_completed: 'Phase completed', phase_requested: 'Phase start requested',
  version_changed: 'Moved to a newer version', awaiting_outcome: 'Waiting for an answer', awaiting_evidence: 'Waiting for proof', waits_for_closing: 'No task while the case is being closed', actions_run: 'Automatic actions ran', task_failed: 'The task could not be updated',
  task_reopened: 'Task reopened', task_cancelled: 'Task canceled', stopped_runaway: 'Stopped: the same steps kept repeating', workflow_completed: 'Workflow completed', workflow_cancelled: 'Workflow stopped', instance_completed: 'Workflow completed', instance_cancelled: 'Workflow stopped',
};
const VIA: Record<string, string> = { task: 'From the task', record: 'From the record', auto: 'Automatically', override: 'By a supervisor, without the record', timer: 'Its date arrived', approval: 'From the approval' };

/** The details of a history entry in plain words. */
function linesOf(event: WorkflowEvent, person: (id: unknown) => string): string[] {
  const d = event.detail ?? {}; const text = (key: string) => (typeof d[key] === 'string' && d[key].trim() ? (d[key] as string) : null);
  return [
    text('outcome') && `Answer: ${text('outcome')}`, text('via') && VIA[text('via')!],
    event.type === 'step_reassigned' && text('to') && `${text('from') ? `From ${person(d.from)} to` : 'To'} ${person(d.to)}`,
    ['due_date_changed', 'deadline_replaced'].includes(event.type) && `${text('from') ? `From ${formatDate(text('from')!)} to` : 'To'} ${text('to') ? formatDate(text('to')!) : 'no date'}`,
    text('reason') && `Reason: ${text('reason')}`, text('note') && `Comment: ${text('note')}`, text('message'),
  ].filter((l): l is string => Boolean(l));
}

export function History({ events, titles }: { events: WorkflowEvent[]; /** The name of a step, where the list is about more than one. */ titles?: Map<string, string> }) {
  const { personName } = useMeta(); if (!events.length) return <p className="wfb-say">Nothing yet.</p>;
  return (
    <ul className="wf-events l-list l-grid l-g12">{events.map((e) => {
      const step = titles && e.step_key ? titles.get(e.step_key) ?? (typeof e.detail?.title === 'string' ? e.detail.title : null) : null;
      return <li key={String(e.id)}><b>{EVENTS[e.type] ?? 'Changed'}{step && `: ${step}`}</b>{linesOf(e, personName).map((l, i) => <div key={i}>{l}</div>)}<small>{e.actor_name ?? 'SupportSync'}, {formatDateTime(e.at)}</small></li>;
    })}</ul>
  );
}
