// One task: change anything inline, tick a checklist, add subtasks, comment, and see what it is about.
// A task made by a workflow shows its step: finishing the step (with its outcome and evidence)
// finishes the task and moves the member's workflow on.
import { BranchesOutlined, CheckOutlined, DeleteOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, DatePicker, Divider, Drawer, Empty, Input, List, Select, Skeleton, Space, Tag, TimePicker, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { recordPath } from '../../platform/FieldValue';
import { StepDrawer } from '../workflow/runtime/StepDrawer';
import { useStepActions } from '../workflow/runtime/StepActions';
import type { TaskRow } from './taskUtils';

interface ChecklistItem { id: string; text: string; done: boolean }
interface ActivityEntry { id: string; type: string; subject: string | null; body: string | null; user_name: string | null; occurred_at: string }

export function TaskDrawer({ taskId, onClose, onChanged }: { taskId: string | null; onClose: () => void; onChanged: () => void }) {
  const { meta, picklist, can, personName } = useMeta();
  const { message, modal } = App.useApp();
  const task = useQuery({ queryKey: ['record', 'task', taskId], queryFn: () => api<TaskRow>(`/api/o/task/${taskId}`), enabled: Boolean(taskId) });
  const t = task.data;
  const subtasks = useQuery({ queryKey: ['records', 'task', 'subtasks', taskId], queryFn: () => listRecords('task', { filters: [{ field: 'parent_task_id', op: 'eq', value: taskId }], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 100 }), enabled: Boolean(taskId) });
  const activity = useQuery({ queryKey: ['activity', 'task', taskId], queryFn: () => api<{ entries: ActivityEntry[] }>(`/api/o/task/${taskId}/activity`), enabled: Boolean(taskId) });
  const step = useQuery({ queryKey: ['workflow', 'step-by-task', taskId], queryFn: () => api<{ stepId: string | null; subject?: { object: string; id: string }; canOverride?: boolean }>(`/api/workflow/steps/by-task/${taskId}`), enabled: Boolean(taskId && t?.source === 'workflow') });
  const [stepOpen, setStepOpen] = useState(false);
  const stepActions = useStepActions(step.data?.canOverride === true);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [newItem, setNewItem] = useState('');
  const [newSub, setNewSub] = useState('');
  const [comment, setComment] = useState('');
  useEffect(() => { if (t) { setSubject(t.subject ?? ''); setDescription(t.description ?? ''); } }, [t]);
  const editable = can('task.edit');
  const checklist: ChecklistItem[] = Array.isArray(t?.checklist) ? (t!.checklist as ChecklistItem[]) : [];

  const save = async (values: Record<string, unknown>, done?: string) => {
    if (!t) return;
    try { await api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }); if (done) void message.success(done); void task.refetch(); onChanged(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const setChecklist = (items: ChecklistItem[]) => void save({ checklist: items });
  const addSub = async () => {
    if (!t || !newSub.trim()) return;
    try { await api('/api/o/task', { json: { subject: newSub.trim(), parent_task_id: t.id, assignee_id: t.assignee_id ?? meta.user.id, member_id: t.member_id, episode_id: t.episode_id, status: 'open' } }); setNewSub(''); void subtasks.refetch(); onChanged(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); }
  };
  const addComment = async () => {
    if (!t || !comment.trim()) return;
    try { await api(`/api/o/task/${t.id}/activity`, { json: { type: 'note', body: comment.trim() } }); setComment(''); void activity.refetch(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save the comment.'); }
  };
  const remove = () => modal.confirm({ title: 'Delete this task?', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/o/task/${t!.id}`, { method: 'DELETE' }); onChanged(); onClose(); } });
  const labels = (t?._labels ?? {}) as Record<string, string | null>;
  const fromWorkflow = t?.source === 'workflow';
  const done = t?.status === 'done';

  return (
    <Drawer open={Boolean(taskId)} onClose={onClose} size={560} destroyOnHidden title={null} closable className="tk-drawer"
      extra={t && editable && can('task.delete') && !fromWorkflow ? <Button type="text" danger icon={<DeleteOutlined />} aria-label="Delete task" onClick={remove} /> : null}>
      {task.isLoading ? <Skeleton active /> : task.error || !t ? <Alert type="error" showIcon title="This task could not be opened." /> : (
        <div className="tk-detail">
          <div className="tk-detail-head">
            <Button type={done ? 'default' : 'primary'} icon={<CheckOutlined />} onClick={() => (fromWorkflow ? setStepOpen(true) : void save({ status: done ? 'open' : 'done' }, done ? 'Reopened' : 'Done'))} disabled={!editable}>
              {fromWorkflow ? 'Open the step to finish' : done ? 'Mark not done' : 'Mark done'}
            </Button>
            {fromWorkflow && <Tag icon={<BranchesOutlined />}>Made by a workflow</Tag>}
          </div>
          <Input.TextArea variant="borderless" className="tk-detail-title" value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={() => subject.trim() && subject !== t.subject && void save({ subject: subject.trim() })} autoSize maxLength={255} aria-label="Task" disabled={!editable} />
          {fromWorkflow && step.data?.stepId && (
            <Alert type="info" showIcon className="tk-step-alert" title="This task is a step in the member's workflow."
              description="Finishing it records the step's outcome and any evidence it needs, then starts the next steps." action={<Button size="small" onClick={() => setStepOpen(true)}>Open the step</Button>} />
          )}
          <dl className="tk-fields">
            <div><dt>Status</dt><dd><Select size="small" value={t.status} onChange={(v) => (fromWorkflow && v === 'done' ? setStepOpen(true) : void save({ status: v }))} options={(picklist('task_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Status" /></dd></div>
            <div><dt>Assigned to</dt><dd><Select size="small" showSearch={{ optionFilterProp: 'label' }} allowClear value={t.assignee_id ?? undefined} placeholder="Unassigned" onChange={(v) => void save({ assignee_id: v ?? null })} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} className="tk-field" disabled={!editable} aria-label="Assigned to" /></dd></div>
            <div><dt>Due</dt><dd><Space size={4}><DatePicker size="small" value={t.due_date ? dayjs(t.due_date) : null} onChange={(d) => void save({ due_date: d ? d.format('YYYY-MM-DD') : null })} format="ddd, MMM D, YYYY" disabled={!editable} aria-label="Due date" /><TimePicker size="small" use12Hours format="h:mm a" minuteStep={15} value={t.due_time ? dayjs(`2000-01-01T${t.due_time}`) : null} onChange={(d) => void save({ due_time: d ? d.format('HH:mm') : null })} placeholder="Time" disabled={!editable} aria-label="Due time" /></Space></dd></div>
            <div><dt>Priority</dt><dd><Select size="small" value={t.priority ?? 'normal'} onChange={(v) => void save({ priority: v })} options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Priority" /></dd></div>
            <div><dt>Type</dt><dd><Select size="small" value={t.type ?? undefined} onChange={(v) => void save({ type: v })} options={(picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Type" /></dd></div>
            {(t.member_id || t.episode_id) && <div><dt>About</dt><dd><Space wrap>{t.member_id && <Link to={recordPath('member', t.member_id)}><LinkOutlined /> {labels.member_id ?? 'Member'}</Link>}{t.episode_id && <Link to={recordPath('episode', t.episode_id)}><LinkOutlined /> {labels.episode_id ?? 'Episode'}</Link>}</Space></dd></div>}
            {t.parent_task_id && <div><dt>Part of</dt><dd><Link to={`/tasks?task=${t.parent_task_id}`}>{labels.parent_task_id ?? 'Parent task'}</Link></dd></div>}
          </dl>
          <Typography.Title level={5}>Details</Typography.Title>
          <Input.TextArea value={description} onChange={(e) => setDescription(e.target.value)} onBlur={() => description !== (t.description ?? '') && void save({ description })} autoSize={{ minRows: 2, maxRows: 12 }} placeholder="Add details" aria-label="Details" disabled={!editable} />

          <Typography.Title level={5} className="ss-gap-top">Checklist {checklist.length > 0 && <Typography.Text type="secondary">{checklist.filter((c) => c.done).length}/{checklist.length}</Typography.Text>}</Typography.Title>
          <div className="tk-checklist">
            {checklist.map((c, i) => (
              <div key={c.id} className="tk-check-item">
                <Checkbox checked={c.done} onChange={(e) => setChecklist(checklist.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))} disabled={!editable}><span className={c.done ? 'tk-struck' : undefined}>{c.text}</span></Checkbox>
                {editable && <Button size="small" type="text" aria-label={`Remove ${c.text}`} onClick={() => setChecklist(checklist.filter((_, j) => j !== i))}>×</Button>}
              </div>
            ))}
            {editable && <Input size="small" prefix={<PlusOutlined />} placeholder="Add an item" value={newItem} onChange={(e) => setNewItem(e.target.value)} onPressEnter={() => { if (newItem.trim()) { setChecklist([...checklist, { id: crypto.randomUUID(), text: newItem.trim(), done: false }]); setNewItem(''); } }} aria-label="Add a checklist item" />}
          </div>

          <Typography.Title level={5} className="ss-gap-top">Subtasks</Typography.Title>
          <List size="small" dataSource={(subtasks.data?.records ?? []) as unknown as TaskRow[]} locale={{ emptyText: ' ' }} renderItem={(s) => (
            <List.Item><Checkbox checked={s.status === 'done'} onChange={(e) => void api(`/api/o/task/${s.id}`, { method: 'PATCH', json: { status: e.target.checked ? 'done' : 'open' } }).then(() => { void subtasks.refetch(); onChanged(); })} disabled={!editable}><span className={s.status === 'done' ? 'tk-struck' : undefined}>{s.subject}</span></Checkbox>{s.assignee_id && <Typography.Text type="secondary">{personName(s.assignee_id)}</Typography.Text>}</List.Item>
          )} />
          {can('task.create') && <Input size="small" prefix={<PlusOutlined />} placeholder="Add a subtask" value={newSub} onChange={(e) => setNewSub(e.target.value)} onPressEnter={() => void addSub()} aria-label="Add a subtask" />}

          <Divider />
          <Typography.Title level={5}>Comments</Typography.Title>
          <Space.Compact className="ss-full">
            <Input placeholder="Write a comment" value={comment} onChange={(e) => setComment(e.target.value)} onPressEnter={() => void addComment()} aria-label="Write a comment" />
            <Button type="primary" onClick={() => void addComment()} disabled={!comment.trim()}>Post</Button>
          </Space.Compact>
          {(activity.data?.entries ?? []).length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No comments yet." /> : (
            <List size="small" dataSource={activity.data!.entries} renderItem={(a) => <List.Item><List.Item.Meta title={<span>{a.user_name ?? 'Someone'} <Typography.Text type="secondary" title={formatDateTime(a.occurred_at)}>{fromNow(a.occurred_at)}</Typography.Text></span>} description={<span className="tk-comment">{a.body ?? a.subject}</span>} /></List.Item>} />
          )}
          <Typography.Paragraph type="secondary" className="tk-note ss-gap-top">
            Created {t.created_at ? formatDateTime(t.created_at) : ''}{t.created_by ? ` by ${personName(t.created_by)}` : fromWorkflow ? ' by a workflow' : ''}{done && t.completed_at ? ` · done ${formatDateTime(t.completed_at)}${t.completed_by ? ` by ${personName(t.completed_by)}` : ''}` : ''}
          </Typography.Paragraph>
        </div>
      )}
      {stepOpen && step.data?.stepId && (
        <StepDrawer stepId={step.data.stepId} onClose={() => { setStepOpen(false); void task.refetch(); onChanged(); }} actions={stepActions} canEdit={step.data.subject ? can(`${step.data.subject.object}.edit`) : false} recordLink={step.data.subject ? { to: recordPath(step.data.subject.object, step.data.subject.id), label: 'Open the case' } : undefined} />
      )}
      {/* The step's Complete, Skip and Hand over dialogs. */}
      {stepActions.element}
    </Drawer>
  );
}
