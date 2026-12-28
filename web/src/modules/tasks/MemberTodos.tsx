// The member's open tasks, opened from the member's header: the benchmark EHR opens patient-specific To Dos from an icon on
// the Patient Ribbon (manual topic "To Dos"; docs/requirements/tasks-rebuild-precedents.md, "Member To Dos").
import { useShortPanel } from '../../ui/size';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Input, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { agencyToday, count } from '../../lib/format';
import { listRecords } from '../../lib/records';
import { Icon } from '../../ui/Icon';
import { Count, Nothing } from '../../ui/Page';
import { parseQuickAdd } from './quickAdd';
import { TaskDrawer } from './TaskDrawer';
import { useTaskActions } from './TaskRowView';
import { compareTasks, type TaskRow } from './taskUtils';
import '../../styles/tasks.css';

/** How many of the coming tasks stand there before the rest is asked for. */
const FIRST = 5;

export function MemberTodos({ memberId, memberName }: { memberId: string; memberName: string }) {
  const { meta, can, personName } = useMeta();
  const { message } = App.useApp();
  const panel = useShortPanel(560);
  const [open, setOpen] = useState(false); const [all, setAll] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const actions = useTaskActions((id) => setTaskId(id));
  const today = agencyToday();
  const list = useQuery({
    queryKey: ['records', 'task', 'member-todos', memberId],
    queryFn: () => listRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 200 }),
    enabled: can('task.view'),
  });
  if (!can('task.view')) return null;
  const rows = ((list.data?.records ?? []) as unknown as TaskRow[]).sort(compareTasks);
  // Red is for what is late, and says how many: the number of open tasks beside it stays plain.
  const isLate = (t: TaskRow) => Boolean(t.due_date && t.due_date < today);
  const late = rows.filter(isLate).length;
  const add = async () => {
    const parsed = parseQuickAdd(text, today, meta.people.filter((p) => p.status === 'active').map((p) => ({ id: p.id, name: p.name })));
    if (!parsed.subject) return;
    try {
      await api('/api/o/task', { json: { subject: parsed.subject, due_date: parsed.due, due_time: parsed.time, priority: parsed.priority, assignee_id: parsed.assigneeId ?? meta.user.id, labels: parsed.labels.length ? parsed.labels : undefined, status: 'open', type: 'to_do', member_id: memberId } });
      setText(''); actions.refresh();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); }
  };
  return (
    <>
      <Button icon={<Icon name="tasks" />} onClick={() => setOpen(true)} aria-label={`Tasks for ${memberName}: ${list.data?.total ?? 0} open${late ? `, ${late} late` : ''}`}><span className="pg-word">Tasks</span>{Boolean(list.data?.total) && <Count n={list.data!.total} />}{late > 0 && <span className="mt-late">{late} late</span>}</Button>
      {/* One panel at a time: the list steps aside while a task is open and comes back when it closes. */}
      <Drawer open={open && !taskId} onClose={() => setOpen(false)} title={`Tasks for ${memberName}`} placement={panel.placement} size={panel.size} destroyOnHidden rootClassName={`tk-drawer ${panel.className}`}>
        {can('task.create') && (
          <div className="tk-inline-add tk-inline-add-boxed">
            <PlusOutlined aria-hidden />
            <Input variant="borderless" placeholder="Add task" value={text} onChange={(e) => setText(e.target.value)} onPressEnter={() => void add()} aria-label={`Add task for ${memberName}`} />
          </div>
        )}
        {list.isPending ? <Skeleton active /> : rows.length === 0 ? <Nothing title="No open tasks" /> : (
          <div className="tk-of-member">
            {[{ name: 'Late', of: rows.filter(isLate), late: true }, { name: 'Next', of: rows.filter((t) => !isLate(t)), late: false }].filter((g) => g.of.length > 0).map((g) => (
              <section key={g.name} className={g.late ? 'is-late' : undefined} aria-label={g.name}>
                <h3>{g.name} <span>{g.of.length}</span></h3>
                {(g.late || all ? g.of : g.of.slice(0, FIRST)).map((t) => (
                  <button key={t.id} type="button" onClick={() => setTaskId(t.id)}>
                    <span className="tk-leaf">{t.due_date ? <><small>{dayjs(t.due_date).format('MMM')}</small><b>{dayjs(t.due_date).date()}</b></> : <Icon name="calendar" size={16} label="No due date" />}</span>
                    <span className="l-min0"><strong>{t.subject}</strong><small>{g.late && <i>{count(dayjs(today).diff(dayjs(t.due_date), 'day'), 'day')} late</i>}{t.assignee_id ? personName(t.assignee_id) : 'Unassigned'}</small></span>
                    <Icon name="right" size={12} />
                  </button>
                ))}
                {!g.late && !all && g.of.length > FIRST && <Button type="link" className="tk-link" onClick={() => setAll(true)}>Show {g.of.length - FIRST} more</Button>}
              </section>
            ))}
          </div>
        )}
      </Drawer>
      <TaskDrawer taskId={taskId} onClose={() => setTaskId(null)} onChanged={actions.refresh} onOpenTask={setTaskId} onDeleted={(t) => { actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />
    </>
  );
}
