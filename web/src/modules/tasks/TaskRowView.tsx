// One task row, as in Asana's list: a round checkbox that completes with Undo, the title, what it is about, the
// category color, priority and due date (red when overdue). Shared by My tasks and the queues
// (docs/requirements/tasks-rebuild-precedents.md, "My tasks" rows).
import { Icon, type IconName } from '../../ui/Icon';
import { CheckOutlined, RetweetOutlined, UndoOutlined, EditOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Tag, Tooltip, Dropdown, Input } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { act } from '../documents/api';
import { useMeta } from '../../lib/meta';
import { dueWords } from '../../lib/format';
import { useSize } from '../../ui/size';
import { describeRepeat, sourceLabel, type TaskRow } from './taskUtils';

export function useTaskActions(onOpen: (id: string) => void) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const refresh = useCallback(() => { void client.invalidateQueries({ queryKey: ['records', 'task'] }); void client.invalidateQueries({ queryKey: ['tasks'] }); }, [client]);
  const undoable = (text: string, undo: () => void) => {
    const key = `undo-${Date.now()}`;
    void message.success({ key, duration: 8, content: <span>{text} <Button size="small" type="link" icon={<UndoOutlined />} onClick={() => { message.destroy(key); undo(); }}>Undo</Button></span> });
  };
  const patch = async (task: { id: string }, values: Record<string, unknown>, done?: string) => {
    try { await api(`/api/o/task/${task.id}`, { method: 'PATCH', json: values }); if (done) void message.success(done); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const complete = async (task: TaskRow) => {
    // A workflow step may need an answer or evidence: its drawer asks for it.
    if (task.source === 'workflow' && task.status !== 'done') { onOpen(task.id); return; }
    const reopening = task.status === 'done';
    try {
      await api(`/api/o/task/${task.id}`, { method: 'PATCH', json: { status: reopening ? 'open' : 'done' } });
      refresh();
      if (reopening) void message.success('Reopened');
      else undoable(task.recurrence ? `Completed. Next task added (${describeRepeat(task.recurrence).toLowerCase()}).` : 'Completed', () => void patch(task, { status: task.status }, 'Reopened'));
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const restore = async (ids: string[]) => {
    const results = await Promise.allSettled(ids.map((id) => api(`/api/tasks/${id}/restore`, { json: {} })));
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) void message.error(`${failed} could not be restored.`); else void message.success(ids.length === 1 ? 'Task restored' : `${ids.length} tasks restored`);
    refresh();
  };
  return { refresh, undoable, patch, complete, restore };
}

/** Tasks that wait on an unfinished one, asked once for every list on the screen. */
export function useWaiting(): Set<string> {
  const ids = useQuery({ queryKey: ['tasks', 'waiting'], queryFn: () => act<{ ids: string[] }>('list_waiting_tasks', {}), staleTime: 30_000 }).data?.ids;
  return new Set(ids);
}

/** For a task with subtasks: how many are done, of how many. */
function useSubtasks(): Record<string, [number, number]> {
  return useQuery({ queryKey: ['tasks', 'subtask-counts'], queryFn: () => api<{ counts: Record<string, [number, number]> }>('/api/tasks/subtask-counts'), staleTime: 30_000 }).data?.counts ?? {};
}

const done_ = (task: TaskRow) => task.status === 'done';

export function TaskRowView({ task, today, open, onOpen, actions, leading, trailing, draggableProps, showAssignee, columns, canComplete = true, onAddBelow, selected, onSelect, choosing, touch }: {
  task: TaskRow; today: string; open: boolean; onOpen: (id: string) => void; actions: ReturnType<typeof useTaskActions>;
  leading?: ReactNode; trailing?: ReactNode; draggableProps?: Record<string, unknown>; showAssignee?: boolean; /** The member and the area stand in columns of their own (Attio's tasks). */ columns?: boolean; canComplete?: boolean;
  /** Enter on the row opens a new one under it; a click opens the task. */ onAddBelow?: () => void;
  /** Ctrl or Command click, and Shift click, select rows. */ selected?: boolean; onSelect?: (how: 'one' | 'range') => void;
  /** Rows are being chosen by finger: the box stands where the circle stood. */ choosing?: boolean; /** Hold to choose, then tap (ui/choosing.ts). */ touch?: Record<string, unknown>;
}) {
  const { option, personName, picklist, can } = useMeta();
  // A role that may not complete tasks has no circle to tick; a workflow step is finished on its own screen (TASK-241).
  const mayTick = canComplete && (done_(task) || task.source === 'workflow' || can('task.complete'));
  // The name, the priority and the due date are changed where they stand (TASK-040).
  const [naming, setNaming] = useState<string | null>(null);
  const rename = () => { const next = naming?.trim(); setNaming(null); if (!next || next === task.subject) return; const before = task.subject; void actions.patch(task, { subject: next }).then(() => actions.undoable('Renamed', () => void actions.patch(task, { subject: before }, 'Name restored'))); };
  const done = task.status === 'done';
  const waiting = useWaiting().has(task.id);
  const subs = useSubtasks()[task.id];
  const overdue = !done && task.due_date && task.due_date < today;
  // On a phone (after Attio's tasks) the date and the member stand right under the title; the date is changed in the task's panel.
  const phone = useSize() === 'phone';
  const due = dueWords(task.due_date, today, true);
  const labels = (task._labels ?? {}) as Record<string, string | null>;
  // Beside the few words: which one it is, or else what waits for it, as billing writes it at the end of the sentence.
  const which = task.about ?? /: (\d[\d,]* charges? on hold)$/.exec(task.subject)?.[1];
  const from = sourceLabel(task.source);
  const category = task.type && task.type !== 'to_do' ? option('task_type', task.type) : null;
  const priority = task.priority && task.priority !== 'normal' ? option('priority', task.priority) : null;
  return (
    <div className={`tk-row tk-row-my${done ? ' is-done' : ''}${open ? ' is-open' : ''}${selected ? ' is-selected' : ''}${choosing ? ' is-choosing' : ''}`} {...draggableProps} {...touch}>
      {leading}
      {choosing ? null : mayTick ? (
        <Tooltip title={task.source === 'workflow' && !done ? 'Complete workflow step' : done ? 'Reopen' : 'Mark complete'}>
          <button type="button" className={`tk-check${done ? ' is-on' : ''}`} aria-label={done ? `Reopen ${task.subject}` : `Complete ${task.subject}`} aria-pressed={done} onClick={() => void actions.complete(task)}>{done && <CheckOutlined />}</button>
        </Tooltip>
      ) : <span className="tk-check-gap" aria-hidden />}
      <span className="tk-name">
      {naming !== null ? <Input size="small" className="tk-main" autoFocus value={naming} maxLength={300} onChange={(e) => setNaming(e.target.value)} onPressEnter={rename} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(null); } }} aria-label={`Name of ${task.subject}`} /> : <button type="button" className="tk-main" aria-pressed={selected}
        onClick={(e) => { if (onSelect && (e.metaKey || e.ctrlKey || e.shiftKey)) onSelect(e.shiftKey ? 'range' : 'one'); else onOpen(task.id); }}
        onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); setNaming(task.subject); }
          if (e.key === 'Enter' && onAddBelow && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onAddBelow(); } }}>
        {/* The few words of the sentence, and which one it is where no member says so. Without them, the sentence. */}
        <span className="tk-subject" title={task.subject}>{task.short || task.subject}{task.short && which && <span className="tk-about">{which}</span>}</span>
        <span className="tk-meta">
          {phone && due.words && <span className={done ? 'tk-when' : `tk-when ${due.look}`}>{due.words}</span>}
          {phone && (showAssignee ? <span className="tk-whose">{task.assignee_id ? personName(task.assignee_id) : 'Unassigned'}</span> : task.member_id ? <span className="tk-whose">{labels.member_id ?? 'Member'}</span> : task.short && task.about && <span className="tk-whose">{task.about}</span>)}
          {phone && waiting && <span className="tk-waiting">Waiting</span>}
          {!phone && <>
          {waiting && <span className="tk-waiting">Waiting on another task</span>}
          {!columns && category && <Tag color={category.color && category.color !== 'default' ? category.color : undefined} className="tk-tag" icon={category.icon ? <Icon name={category.icon as IconName} /> : undefined}>{category.label}</Tag>}
          {!columns && from && <span>{from}</span>}
          {task.recurrence && <span><RetweetOutlined aria-hidden /> {describeRepeat(task.recurrence)}</span>}
          {priority && <span className="tk-priority-inline">{priority.label} priority</span>}
          {columns ? null : showAssignee ? <span>{task.assignee_id ? personName(task.assignee_id) : 'Unassigned'}</span> : task.member_id && <span>{labels.member_id ?? 'Member'}</span>}
          {task.due_time && <span>{dayjs(`2000-01-01T${task.due_time}`).format('h:mm A')}</span>}
          {(task.checklist as Array<{ done?: boolean }> | null)?.length ? <span>{(task.checklist as Array<{ done?: boolean }>).filter((c) => c.done).length}/{(task.checklist as unknown[]).length} checked</span> : null}
          {subs && <span>{subs[0]}/{subs[1]} subtasks</span>}
          {(task.labels ?? []).map((l) => <span key={l} className="tk-label">#{l}</span>)}
          </>}
        </span>
      </button>}
      {naming === null && <Button size="small" type="text" className="tk-row-edit" icon={<EditOutlined />} aria-label={`Rename ${task.subject}`} onClick={() => setNaming(task.subject)} />}
      </span>
      <span className="tk-priority-cell">
        <Dropdown trigger={['click']} menu={{ selectedKeys: [task.priority ?? 'normal'], items: (picklist('priority')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: o.value, label: o.label })), onClick: ({ key }) => { const before = task.priority; void actions.patch(task, { priority: key }).then(() => actions.undoable('Priority changed', () => void actions.patch(task, { priority: before }, 'Priority restored'))); } }}>
          <button type="button" className="tk-priority-pick" aria-label={`${priority?.label ?? 'Priority'}: priority of ${task.subject}`}>{priority ? <Tag color={priority.color} className="tk-priority">{priority.label}</Tag> : <span className="tk-priority-none">Priority</span>}</button>
        </Dropdown>
      </span>
      {/* No clear button on the row: one stray click must not wipe a deadline. A date is removed in the task's panel. */}
      {!phone && <DatePicker
        size="small" variant="borderless" className={`tk-due${overdue ? ' is-overdue' : ''}`} format={[(d: dayjs.Dayjs) => (d.format('YYYY-MM-DD') === today ? 'Today' : d.format('MMM D')), 'MM/DD/YYYY']} placeholder="No date" allowClear={false} suffix={null}
        value={task.due_date ? dayjs(task.due_date) : null}
        onChange={(d) => { if (!d) return; const before = task.due_date; void actions.patch(task, { due_date: d.format('YYYY-MM-DD') }).then(() => actions.undoable(`Due ${d.format('ddd, MMM D')}`, () => void actions.patch(task, { due_date: before }, 'Date restored'))); }}
        aria-label={`Due date for ${task.subject}`}
      />}
      {columns && !phone && <>
        <span className="tk-col-member">{task.member_id && <Link to={`/o/member/${task.member_id}`}>{labels.member_id ?? 'Member'}</Link>}</span>
        {/* Everything here is the reader's own, so no column says whose it is: the area the task comes from stands there. */}
        <span className="tk-col-area">{[category?.label, from].filter(Boolean).join(', ')}</span>
      </>}
      {trailing}
    </div>
  );
}
