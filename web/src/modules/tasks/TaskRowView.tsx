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
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { act } from '../documents/api';
import { useMeta } from '../../lib/meta';
import { count, dueWords } from '../../lib/format';
import { Face } from '../../ui/Face';
import { useSize } from '../../ui/size';
import { describeRepeat, sourceLabel, type TaskRow } from './taskUtils';

/** The list stands beside the open task: its rows are as narrow as on a phone. */
export const BesideTask = createContext<{ on: boolean; first: (id: string | null) => void }>({ on: false, first: () => undefined });
/** Rows as narrow as a phone's: on a phone, and beside the open task. */
export const useNarrow = () => { const { on } = useContext(BesideTask); return useSize() === 'phone' || on; };
/** Says which task leads the list, so that it stands open beside it before anybody chose one. */
export function useLeading(id: string | null | undefined) { const { first } = useContext(BesideTask); useEffect(() => { if (id !== undefined) first(id); }, [id, first]); }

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

export function TaskRowView({ task, today, open, onOpen, actions, leading, trailing, draggableProps, showAssignee, canComplete = true, onAddBelow, selected, onSelect }: {
  task: TaskRow; today: string; open: boolean; onOpen: (id: string) => void; actions: ReturnType<typeof useTaskActions>;
  leading?: ReactNode; trailing?: ReactNode; draggableProps?: Record<string, unknown>; showAssignee?: boolean; canComplete?: boolean;
  /** Enter on the row opens a new one under it; a click opens the task. */ onAddBelow?: () => void;
  /** Ctrl or Command click, and Shift click, select rows. */ selected?: boolean; onSelect?: (how: 'one' | 'range') => void;
}) {
  const { option, personName, picklist, can } = useMeta();
  // A role that may not complete tasks has no circle to tick; a workflow step is finished on its own screen (TASK-241).
  const mayTick = canComplete && (done_(task) || task.source === 'workflow' || can('task.complete'));
  // The name, the priority and the due date are changed where they stand (TASK-040).
  const [naming, setNaming] = useState<string | null>(null);
  const rename = () => { const next = naming?.trim(); setNaming(null); if (!next || next === task.subject) return; const before = task.subject; void actions.patch(task, { subject: next }).then(() => actions.undoable('Renamed', () => void actions.patch(task, { subject: before }, 'Name restored'))); };
  const done = task.status === 'done';
  const waiting = useWaiting().has(task.id);
  const subs = useSubtasks()[task.id]; const isNew = !done && (task as { _new?: boolean })._new === true;
  const overdue = !done && task.due_date && task.due_date < today;
  // On a phone (after Attio's tasks) the date and the member stand right under the title; the date is changed in the task's panel.
  const small = useSize() === 'phone'; const phone = useNarrow(); const beside = phone && !small;
  const due = dueWords(task.due_date, today, true);
  // How late says more than the day alone: it differs from row to row.
  const lateBy = overdue ? `${count(dayjs(today).diff(dayjs(task.due_date), 'day'), 'day')} late` : null;
  const labels = (task._labels ?? {}) as Record<string, string | null>;
  const from = sourceLabel(task.source);
  const category = task.type && task.type !== 'to_do' ? option('task_type', task.type) : null;
  // Whose it is stands with the work: the face before it and the name under it, so that a list is read by its people.
  const who = showAssignee ? (task.assignee_id ? personName(task.assignee_id) : 'Unassigned') : task.member_id ? labels.member_id ?? 'Member' : null;
  const priority = task.priority && task.priority !== 'normal' ? option('priority', task.priority) : null;
  return (
    <div className={`tk-row tk-row-my${done ? ' is-done' : ''}${open ? ' is-open' : ''}${selected ? ' is-selected' : ''}`} {...draggableProps}>
      {leading}
      {mayTick ? (
        <Tooltip title={task.source === 'workflow' && !done ? 'Complete workflow step' : done ? 'Reopen' : 'Mark complete'}>
          <button type="button" className={`tk-check${done ? ' is-on' : ''}`} aria-label={done ? `Reopen ${task.subject}` : `Complete ${task.subject}`} aria-pressed={done} onClick={() => void actions.complete(task)}>{done && <CheckOutlined />}</button>
        </Tooltip>
      ) : <span className="tk-check-gap" aria-hidden />}
      {!small && <span className="tk-face" aria-hidden>{who && who !== 'Unassigned' ? <Face name={who} /> : <span className="tk-mark"><Icon name={(category?.icon as IconName | undefined) ?? (from ? 'automation' : 'person')} size={16} /></span>}</span>}
      <span className="tk-name l-mid l-flex l-g4 l-min0">
      {naming !== null ? <Input size="small" className="tk-main" autoFocus value={naming} maxLength={300} onChange={(e) => setNaming(e.target.value)} onPressEnter={rename} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(null); } }} aria-label={`Name of ${task.subject}`} /> : <button type="button" className="tk-main" aria-pressed={selected}
        onClick={(e) => { if (onSelect && (e.metaKey || e.ctrlKey || e.shiftKey)) onSelect(e.shiftKey ? 'range' : 'one'); else onOpen(task.id); }}
        onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); setNaming(task.subject); }
          if (e.key === 'Enter' && onAddBelow && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onAddBelow(); } }}>
        <span className="tk-subject l-cut" title={task.subject}>{task.subject.replace(/(?<=[A-Z])-(?=\d)/g, '\u2011')}</span>
        <span className="tk-meta">
          {phone && due.words && <span className={done ? 'tk-when' : `tk-when ${due.look}`}>{done && task.completed_at ? `Completed ${dayjs(String(task.completed_at)).format('MMM D')}` : lateBy ?? due.words}{task.due_time && !done ? `, ${dayjs(`2000-01-01T${task.due_time}`).format('h:mm A')}` : ''}</span>}
          {phone && (showAssignee ? <span className="tk-whose">{task.assignee_id ? personName(task.assignee_id) : 'Unassigned'}</span> : task.member_id && <span className="tk-whose">{labels.member_id ?? 'Member'}</span>)}
          {phone && isNew && <span className="tk-new">New</span>}
          {phone && waiting && <span className="tk-waiting">Waiting</span>}
          {phone && priority && <span className="tk-priority-inline">{priority.label}<span className="ss-sr-only"> priority</span></span>}
          {!phone && <>
          {who && <span className="tk-who">{who}</span>}
          {isNew && <span className="tk-new">New</span>}
          {waiting && <span className="tk-waiting">Waiting on another task</span>}
          {category && (category.color && category.color !== 'default' ? <Tag color={category.color} className="tk-tag" icon={category.icon ? <Icon name={category.icon as IconName} /> : undefined}>{category.label}</Tag> : <span>{category.label}</span>)}
          {from && <span>{from}</span>}
          {task.recurrence && <span><RetweetOutlined aria-hidden /> {describeRepeat(task.recurrence)}</span>}
          {priority && <span className="tk-priority-inline">{priority.label} priority</span>}
          {task.due_time && <span>{dayjs(`2000-01-01T${task.due_time}`).format('h:mm A')}</span>}
          {(task.checklist as Array<{ done?: boolean }> | null)?.length ? <span>{(task.checklist as Array<{ done?: boolean }>).filter((c) => c.done).length}/{(task.checklist as unknown[]).length} checked</span> : null}
          {subs && <span>{subs[0]}/{subs[1]} subtasks</span>}
          {(task.labels ?? []).map((l) => <span key={l} className="tk-label">#{l}</span>)}
          </>}
        </span>
      </button>}
      {naming === null && !beside && <Button size="small" type="text" className="tk-row-edit" icon={<EditOutlined />} aria-label={`Rename ${task.subject}`} onClick={() => setNaming(task.subject)} />}
      </span>
      <span className="tk-priority-cell">
        <Dropdown trigger={['click']} menu={{ selectedKeys: [task.priority ?? 'normal'], items: (picklist('priority')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: o.value, label: o.label })), onClick: ({ key }) => { const before = task.priority; void actions.patch(task, { priority: key }).then(() => actions.undoable('Priority changed', () => void actions.patch(task, { priority: before }, 'Priority restored'))); } }}>
          <button type="button" className="tk-priority-pick" aria-label={`${priority?.label ?? 'Priority'}: priority of ${task.subject}`}>{priority ? <Tag color={priority.color} className="tk-priority">{priority.label}</Tag> : <span className="tk-priority-none">Priority</span>}</button>
        </Dropdown>
      </span>
      {/* No clear button on the row: one stray click must not wipe a deadline. A date is removed in the task's panel. */}
      {!phone && <span className="tk-day"><DatePicker
        size="small" variant="borderless" className={`tk-due${overdue ? ' is-overdue' : ''}`} format="MMM D" placeholder="No date" allowClear={false} suffix={null}
        value={task.due_date ? dayjs(task.due_date) : null}
        onChange={(d) => { if (!d) return; const before = task.due_date; void actions.patch(task, { due_date: d.format('YYYY-MM-DD') }).then(() => actions.undoable(`Due ${d.format('ddd, MMM D')}`, () => void actions.patch(task, { due_date: before }, 'Date restored'))); }}
        aria-label={`Due date for ${task.subject}`}
      />{lateBy && <small>{lateBy}</small>}</span>}
      {small && who && who !== 'Unassigned' && <span className="tk-face" aria-hidden><Face name={who} /></span>}
      {trailing}
    </div>
  );
}
