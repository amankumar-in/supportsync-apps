// The member's To Dos, opened from the member's header: the benchmark EHR opens patient-specific To Dos from an icon on
// the Patient Ribbon (manual topic "To Dos"; docs/requirements/tasks-rebuild-precedents.md, "Member To Dos").
import { CheckSquareOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Badge, Button, Drawer, Empty, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { parseQuickAdd } from './quickAdd';
import { TaskDrawer } from './TaskDrawer';
import { TaskRowView, useTaskActions } from './TaskRowView';
import { compareTasks, todayIso, type TaskRow } from './taskUtils';
import '../../styles/tasks.css';

export function MemberTodos({ memberId, memberName }: { memberId: string; memberName: string }) {
  const { meta, can } = useMeta();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const actions = useTaskActions((id) => setTaskId(id));
  const today = todayIso(meta.agency.timezone);
  const list = useQuery({
    queryKey: ['records', 'task', 'member-todos', memberId],
    queryFn: () => listRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 200 }),
    enabled: can('task.view'),
  });
  if (!can('task.view')) return null;
  const rows = ((list.data?.records ?? []) as unknown as TaskRow[]).sort(compareTasks);
  const add = async () => {
    const parsed = parseQuickAdd(text, today, meta.people.filter((p) => p.status === 'active').map((p) => ({ id: p.id, name: p.name })));
    if (!parsed.subject) return;
    try {
      await api('/api/o/task', { json: { subject: parsed.subject, due_date: parsed.due, due_time: parsed.time, priority: parsed.priority ?? 'normal', assignee_id: parsed.assigneeId ?? meta.user.id, labels: parsed.labels.length ? parsed.labels : undefined, status: 'open', type: 'to_do', member_id: memberId } });
      setText(''); actions.refresh();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); }
  };
  return (
    <>
      <Badge count={list.data?.total ?? 0} size="small" offset={[-4, 4]}>
        <Button size="small" icon={<CheckSquareOutlined />} onClick={() => setOpen(true)} aria-label={`To Dos for ${memberName}: ${list.data?.total ?? 0} open`}>To Dos</Button>
      </Badge>
      <Drawer open={open} onClose={() => setOpen(false)} title={`To Dos · ${memberName}`} size={560} destroyOnHidden>
        {can('task.create') && (
          <div className="tk-inline-add tk-inline-add-boxed">
            <PlusOutlined aria-hidden />
            <Input variant="borderless" placeholder={`Add a task for ${memberName} (for example: call back tomorrow !high)`} value={text} onChange={(e) => setText(e.target.value)} onPressEnter={() => void add()} aria-label={`Add a task for ${memberName}`} />
          </div>
        )}
        {list.isPending ? <Skeleton active /> : rows.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No open tasks for this member." /> : (
          <div className="tk-list">{rows.map((t) => <TaskRowView key={t.id} task={t} today={today} open={taskId === t.id} onOpen={setTaskId} actions={actions} showAssignee />)}</div>
        )}
      </Drawer>
      <TaskDrawer taskId={taskId} onClose={() => setTaskId(null)} onChanged={actions.refresh} onOpenTask={setTaskId} onDeleted={(t) => { actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />
    </>
  );
}
