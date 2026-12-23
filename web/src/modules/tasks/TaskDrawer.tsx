// One task: change anything inline, tick and edit a checklist, open subtasks, comment with @mentions, and
// see its history. A task made by a workflow shows its step: finishing the step (with its outcome and
// evidence) finishes the task and moves the member's workflow on.
import { DateInput } from '../../platform/FieldInput';
import { ArrowDownOutlined, ArrowUpOutlined, BranchesOutlined, CheckOutlined, DeleteOutlined, LinkOutlined, PlusOutlined, RetweetOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Avatar, Button, Checkbox, Divider, Drawer, Empty, Input, InputNumber, Mentions, Modal, Popover, Radio, Select, Skeleton, Space, Tabs, Tag, Tooltip, Typography } from 'antd';
import { DatePicker, TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { fromNow, initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { recordPath } from '../../platform/FieldValue';
import { StepDrawer } from '../workflow/runtime/StepDrawer';
import { useStepActions } from '../workflow/runtime/StepActions';
import { describeRepeat, formatRepeat, parseRepeat, sourceLabel, WEEKDAY_NAMES, WEEKDAY_SHORT, type RepeatRule, type TaskRow, complianceTarget } from './taskUtils';
import { dateFormats } from '../../lib/dates-input';

interface ChecklistItem { id: string; text: string; done: boolean }
interface ActivityEntry { id: string; type: string; subject: string | null; body: string | null; user_name: string | null; occurred_at: string }
interface HistoryEntry { id: string; at: string; user_name: string | null; action: string; summary: string | null; reason: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }

/** "@[Name](id)" tokens shown as highlighted names. */
function CommentText({ text }: { text: string }) {
  const parts = text.split(/(@\[[^\]]+\]\([^)]+\))/g);
  return <span className="tk-comment">{parts.map((p, i) => { const m = /^@\[([^\]]+)\]\(([^)]+)\)$/.exec(p); return m ? <span key={i} className="tk-mention">@{m[1]}</span> : <span key={i}>{p}</span>; })}</span>;
}

export function TaskDrawer({ taskId, onClose, onChanged, onOpenTask, onDeleted }: { taskId: string | null; onClose: () => void; onChanged: () => void; onOpenTask: (id: string) => void; onDeleted: (task: TaskRow) => void }) {
  const { meta, picklist, can, personName, option, object: getObject } = useMeta();
  const { message } = App.useApp();
  const client = useQueryClient();
  const tz = meta.agency.timezone;
  const task = useQuery({ queryKey: ['record', 'task', taskId], queryFn: () => api<TaskRow>(`/api/o/task/${taskId}`), enabled: Boolean(taskId) });
  const t = task.data;
  const subtasks = useQuery({ queryKey: ['records', 'task', 'subtasks', taskId], queryFn: () => listRecords('task', { filters: [{ field: 'parent_task_id', op: 'eq', value: taskId }], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 100 }), enabled: Boolean(taskId) });
  const activity = useQuery({ queryKey: ['activity', 'task', taskId], queryFn: () => api<{ entries: ActivityEntry[] }>(`/api/o/task/${taskId}/activity`), enabled: Boolean(taskId) });
  const history = useQuery({ queryKey: ['history', 'task', taskId], queryFn: () => api<{ entries: HistoryEntry[] }>(`/api/o/task/${taskId}/history`), enabled: Boolean(taskId) });
  const step = useQuery({ queryKey: ['workflow', 'step-by-task', taskId], queryFn: () => api<{ stepId: string | null; subject?: { object: string; id: string }; canOverride?: boolean }>(`/api/workflow/steps/by-task/${taskId}`), enabled: Boolean(taskId && t?.source === 'workflow') });
  const [stepOpen, setStepOpen] = useState(false);
  const stepActions = useStepActions(step.data?.canOverride === true);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [newItem, setNewItem] = useState('');
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [newSub, setNewSub] = useState('');
  const [comment, setComment] = useState('');
  const [posting, setPosting] = useState(false);
  const [checklist, setChecklistState] = useState<ChecklistItem[]>([]);
  useEffect(() => { if (t) { setSubject(t.subject ?? ''); setDescription(t.description ?? ''); setChecklistState(Array.isArray(t.checklist) ? (t.checklist as ChecklistItem[]) : []); } }, [t]);
  const editable = can('task.edit');
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.title ? `${p.name} · ${p.title}` : p.name }));

  const save = async (values: Record<string, unknown>, done?: string) => {
    if (!t) return;
    try { await api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }); if (done) void message.success(done); void task.refetch(); void history.refetch(); onChanged(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); void task.refetch(); }
  };
  // Status: the five fixed ones, with the agency's own statuses (To Do setup) listed under the one they belong to.
  const setup = useQuery({ queryKey: ['tasks', 'setup'], queryFn: () => api<{ statuses: Array<{ key: string; label: string; category: string; active: boolean }> }>('/api/tasks/setup') });
  const fixed = picklist('task_status')?.options ?? [];
  const statusOptions = fixed.map((o) => {
    const own = (setup.data?.statuses ?? []).filter((x) => x.category === o.value && (x.active || x.key === t?.status_detail));
    return own.length ? { label: o.label, options: [{ value: o.value, label: o.label }, ...own.map((x) => ({ value: `detail:${x.key}`, label: x.label }))] } : { value: o.value, label: o.label };
  });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const changeStatus = (v: string) => {
    if (v.startsWith('detail:')) { void save({ status_detail: v.slice(7) }); return; }
    if (fromWorkflow && v === 'done') { setStepOpen(true); return; }
    if (v === 'cancelled') { setCancelReason(''); setCancelOpen(true); return; }
    void save({ status: v, status_detail: null });
  };
  // The checklist changes on screen at once and saves behind.
  const setChecklist = (items: ChecklistItem[]) => { setChecklistState(items); void save({ checklist: items }); };
  const addSub = async () => {
    if (!t || !newSub.trim()) return;
    try { await api('/api/o/task', { json: { subject: newSub.trim(), parent_task_id: t.id, assignee_id: t.assignee_id ?? meta.user.id, member_id: t.member_id, episode_id: t.episode_id, status: 'open' } }); setNewSub(''); void subtasks.refetch(); onChanged(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); }
  };
  const postComment = async () => {
    if (!t || !comment.trim()) return;
    setPosting(true);
    try { await api(`/api/tasks/${t.id}/comments`, { json: { body: comment.trim() } }); setComment(''); void activity.refetch(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not post comment.'); } finally { setPosting(false); }
  };
  const remove = async () => {
    if (!t) return;
    try { await api(`/api/o/task/${t.id}`, { method: 'DELETE' }); onDeleted(t); onClose(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not delete.'); }
  };
  const labels = (t?._labels ?? {}) as Record<string, string | null>;
  const fromWorkflow = t?.source === 'workflow';
  const done = t?.status === 'done';
  const comments = (activity.data?.entries ?? []).filter((a) => a.type === 'comment' || a.type === 'note');
  const createdBy = t?.created_by ? meta.people.find((p) => p.id === t.created_by)?.name : null;
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  // Every change in words: which field, from what, to what (TASK-103).
  const fieldDefs = getObject('task')?.fields ?? [];
  const shown = (key: string, v: unknown): string => {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return 'nothing';
    const f = fieldDefs.find((x) => x.key === key);
    if (f?.type === 'user') return personName(String(v));
    if (f?.type === 'picklist' && f.picklist) return option(f.picklist, v)?.label ?? String(v);
    if (f?.type === 'date' && typeof v === 'string') return dayjs(v.slice(0, 10)).format('MMM D, YYYY');
    if (f?.type === 'datetime' && typeof v === 'string') return when(v);
    if (key === 'checklist' && Array.isArray(v)) return `${v.filter((c: { done?: boolean }) => c.done).length} of ${v.length} checked`;
    if (Array.isArray(v)) return v.map((x) => (f?.key === 'watcher_ids' ? personName(String(x)) : String(x))).join(', ');
    if (f?.type === 'lookup') return 'a linked record';
    const text = String(v);
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  };
  const describeChanges = (h: HistoryEntry): string | null => {
    const entries = Object.entries(h.changes ?? {}).filter(([k]) => !['updated_at', 'updated_by', 'owner_id', 'completed_at', 'completed_by', 'reminded_at', 'position'].includes(k));
    if (!entries.length) return null;
    return entries.map(([k, c]) => `changed ${(fieldDefs.find((f) => f.key === k)?.label ?? k).toLowerCase()} from ${shown(k, c.from)} to ${shown(k, c.to)}`).join('; ');
  };
  const links = t ? (['referral_id', 'lead_id', 'organization_id', 'contact_id', 'opportunity_id'] as const).filter((k) => t[k]).map((k) => ({ key: k, object: k.replace(/_id$/, ''), id: t[k] as string, label: labels[k] ?? k.replace(/_id$/, '') })) : [];

  return (
    <Drawer open={Boolean(taskId)} onClose={onClose} size={600} destroyOnHidden title={<span className="ss-sr-only">Task details</span>} closable className="tk-drawer" aria-label={t ? `Task: ${t.subject}` : 'Task'}
      extra={t && editable && can('task.delete') && !fromWorkflow ? <Tooltip title="Delete task"><Button type="text" danger icon={<DeleteOutlined />} aria-label="Delete task" onClick={() => void remove()} /></Tooltip> : null}>
      {task.isLoading ? <Skeleton active /> : task.error || !t ? <Alert type="error" showIcon title="Task could not be loaded." /> : (
        <div className="tk-detail">
          <div className="tk-detail-head">
            <Button type={done ? 'default' : 'primary'} icon={<CheckOutlined />} onClick={() => (fromWorkflow ? setStepOpen(true) : void save({ status: done ? 'open' : 'done' }, done ? 'Reopened' : 'Completed'))} disabled={!editable} autoFocus>
              {fromWorkflow ? 'Complete step' : done ? 'Reopen' : 'Mark complete'}
            </Button>
            {t.source && <Tag icon={fromWorkflow ? <BranchesOutlined /> : undefined}>{sourceLabel(t.source)}</Tag>}
            {t.recurrence && <Tag icon={<RetweetOutlined />}>{describeRepeat(t.recurrence)}</Tag>}
          </div>
          <Input.TextArea variant="borderless" className="tk-detail-title" value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={() => subject.trim() && subject !== t.subject && void save({ subject: subject.trim() })} autoSize maxLength={255} aria-label="Task title" disabled={!editable} />
          {fromWorkflow && step.data?.stepId && (
            <Alert type="info" showIcon className="tk-step-alert" title="Workflow step" action={<Button size="small" onClick={() => setStepOpen(true)}>Open step</Button>} />
          )}
          {complianceTarget(t.source_key, t.member_id) && <Alert type="info" showIcon className="tk-step-alert" title={t.source_key?.startsWith('card_scan:') ? 'Insurance card' : t.source_key?.startsWith('todo') ? 'Member website to-do' : ['Foster care', 'Medications', 'Orders', 'Prescribing', 'Assessment', 'Plan form'].includes(String(t.source)) ? String(t.source) : t.source === 'Member website' ? 'Medications' : 'Compliance'} action={<Link to={complianceTarget(t.source_key, t.member_id)!}><Button size="small">Open item</Button></Link>} />}
          <dl className="tk-fields">
            <div><dt>Status</dt><dd><Select size="small" value={t.status_detail ? `detail:${String(t.status_detail)}` : t.status} onChange={(v: string) => changeStatus(v)} options={statusOptions} className="tk-field" disabled={!editable} aria-label="Status" />
              {t.status === 'cancelled' && t.cancel_reason ? <Typography.Text type="secondary" className="tk-cancel-reason">Cancelled: {String(t.cancel_reason)}</Typography.Text> : null}</dd></div>
            <div><dt>Assigned to</dt><dd><Select size="small" showSearch={{ optionFilterProp: 'label' }} allowClear value={t.assignee_id ?? undefined} placeholder="Unassigned" onChange={(v) => void save({ assignee_id: v ?? null })} options={people} className="tk-field" disabled={!editable} aria-label="Assigned to" /></dd></div>
            <div><dt>Due</dt><dd className="tk-due-cell"><DatePicker size="small" value={t.due_date ? dayjs(t.due_date) : null} onChange={(d) => void save({ due_date: d ? d.format('YYYY-MM-DD') : null })} format={['ddd, MMM D, YYYY', 'M/D/YYYY', 'YYYY-MM-DD']} disabled={!editable} aria-label="Due date" className="tk-date" /><TimePicker size="small" use12Hours format="h:mm a" minuteStep={15} value={t.due_time ? dayjs(`2000-01-01T${t.due_time}`) : null} onChange={(d) => void save({ due_time: d ? d.format('HH:mm') : null })} placeholder="Time" disabled={!editable} aria-label="Due time" className="tk-time" /></dd></div>
            <div><dt>Remind me</dt><dd><DateInput size="small" showTime value={t.remind_at ? String(t.remind_at) : undefined} onChange={(d) => void save({ remind_at: d }, d ? 'Reminder set' : 'Reminder removed')} disabled={!editable} placeholder="No reminder" aria-label="Remind me" className="tk-date" /></dd></div>
            <div><dt>Repeats</dt><dd><RepeatPicker value={t.recurrence} disabled={!editable || fromWorkflow} onChange={(v) => void save({ recurrence: v }, v ? 'Repeat set' : 'Repeat removed')} /></dd></div>
            <div><dt>Priority</dt><dd><Select size="small" value={t.priority ?? 'normal'} onChange={(v) => void save({ priority: v })} options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Priority" /></dd></div>
            <div><dt>Type</dt><dd><Select size="small" value={t.type ?? undefined} onChange={(v) => void save({ type: v })} options={(picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Type" /></dd></div>
            <div><dt>Queue</dt><dd><LookupSelect object="task_queue" value={(t.queue_id as string | null) ?? null} label={labels.queue_id} placeholder="No queue" disabled={!editable} onChange={(v) => void save(v ? { queue_id: v } : { queue_id: null }, v ? 'Queue set' : 'Queue cleared')} ariaLabel="Queue" /></dd></div>
            <div><dt>Backup</dt><dd><Select size="small" showSearch={{ optionFilterProp: 'label' }} allowClear value={t.backup_assignee_id ?? undefined} placeholder="No backup" onChange={(v) => void save({ backup_assignee_id: v ?? null })} options={people} className="tk-field" disabled={!editable} aria-label="Backup" /></dd></div>
            <div><dt>Followers</dt><dd><Select size="small" mode="multiple" showSearch={{ optionFilterProp: 'label' }} value={t.watcher_ids ?? []} placeholder="None" onChange={(v) => void save({ watcher_ids: v })} options={people} className="tk-field" disabled={!editable} aria-label="Followers" maxTagCount="responsive" /></dd></div>
            <div><dt>Start</dt><dd><DatePicker size="small" value={t.start_date ? dayjs(t.start_date) : null} onChange={(d) => void save({ start_date: d ? d.format('YYYY-MM-DD') : null })} format={dateFormats('ddd, MMM D, YYYY')} disabled={!editable} aria-label="Start date" placeholder="No start date" className="tk-date" /></dd></div>
            <div><dt>Estimate</dt><dd><InputNumber size="small" min={0} max={2400} step={15} value={t.estimate_minutes ?? null} onChange={(v) => void save({ estimate_minutes: v ?? null })} suffix="min" disabled={!editable} aria-label="Estimated minutes" className="tk-number" /></dd></div>
            <div><dt>Labels</dt><dd><Select size="small" mode="tags" value={t.labels ?? []} onChange={(v) => void save({ labels: v })} placeholder="Add labels" className="tk-field" disabled={!editable} aria-label="Labels" tokenSeparators={[',']} /></dd></div>
            <div><dt>Member</dt><dd><LookupSelect object="member" value={t.member_id} label={labels.member_id} placeholder="No member" disabled={!editable || fromWorkflow} onChange={(v) => void save({ member_id: v })} ariaLabel="Member" link /></dd></div>
            {(t.episode_id || t.member_id) && <div><dt>Episode</dt><dd><LookupSelect object="episode" value={t.episode_id} label={labels.episode_id} placeholder="No episode" disabled={!editable || fromWorkflow} onChange={(v) => void save({ episode_id: v })} ariaLabel="Episode" filter={t.member_id ? { field: 'member_id', value: t.member_id } : undefined} link /></dd></div>}
            <div><dt>Waiting on</dt><dd><LookupSelect object="task" value={t.blocked_by_id} label={labels.blocked_by_id} placeholder="None" disabled={!editable} onChange={(v) => void save({ blocked_by_id: v })} ariaLabel="Waiting on task" onOpen={onOpenTask} /></dd></div>
            {links.length > 0 && <div><dt>Related</dt><dd><Space wrap>{links.map((l) => <Link key={l.key} to={recordPath(l.object, l.id)}><LinkOutlined /> {l.label}</Link>)}</Space></dd></div>}
            {t.parent_task_id && <div><dt>Part of</dt><dd><Button type="link" size="small" className="tk-link" onClick={() => onOpenTask(t.parent_task_id!)}>{labels.parent_task_id ?? 'Parent task'}</Button></dd></div>}
          </dl>
          <Typography.Title level={5}>Description</Typography.Title>
          <Input.TextArea value={description} onChange={(e) => setDescription(e.target.value)} onBlur={() => description !== (t.description ?? '') && void save({ description })} autoSize={{ minRows: 2, maxRows: 12 }} placeholder="Description" aria-label="Description" disabled={!editable} />

          <Typography.Title level={5} className="ss-gap-top">Checklist {checklist.length > 0 && <Typography.Text type="secondary">{checklist.filter((c) => c.done).length}/{checklist.length}</Typography.Text>}</Typography.Title>
          <div className="tk-checklist">
            {checklist.map((c, i) => (
              <div key={c.id} className="tk-check-item">
                <Checkbox checked={c.done} onChange={(e) => setChecklist(checklist.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))} disabled={!editable} aria-label={c.text} />
                {editingItem === c.id
                  ? <Input size="small" autoFocus defaultValue={c.text} onPressEnter={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (v) setChecklist(checklist.map((x, j) => (j === i ? { ...x, text: v } : x))); setEditingItem(null); }} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.text) setChecklist(checklist.map((x, j) => (j === i ? { ...x, text: v } : x))); setEditingItem(null); }} aria-label="Edit item" />
                  : <button type="button" className={`tk-item-text${c.done ? ' tk-struck' : ''}`} onClick={() => editable && setEditingItem(c.id)}>{c.text}</button>}
                {editable && (
                  <Space size={0}>
                    <Button size="small" type="text" icon={<ArrowUpOutlined />} aria-label={`Move ${c.text} up`} disabled={i === 0} onClick={() => { const n = [...checklist]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; setChecklist(n); }} />
                    <Button size="small" type="text" icon={<ArrowDownOutlined />} aria-label={`Move ${c.text} down`} disabled={i === checklist.length - 1} onClick={() => { const n = [...checklist]; [n[i + 1], n[i]] = [n[i]!, n[i + 1]!]; setChecklist(n); }} />
                    <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={`Remove ${c.text}`} onClick={() => setChecklist(checklist.filter((_, j) => j !== i))} />
                  </Space>
                )}
              </div>
            ))}
            {editable && <Input size="small" prefix={<PlusOutlined />} placeholder="Add item" value={newItem} onChange={(e) => setNewItem(e.target.value)} onPressEnter={() => { if (newItem.trim()) { setChecklist([...checklist, { id: crypto.randomUUID(), text: newItem.trim(), done: false }]); setNewItem(''); } }} aria-label="Add checklist item" />}
          </div>

          <Typography.Title level={5} className="ss-gap-top">Subtasks</Typography.Title>
          <div className="tk-subtasks">
            {((subtasks.data?.records ?? []) as unknown as TaskRow[]).map((s) => (
              <div key={s.id} className="tk-subtask">
                <Checkbox checked={s.status === 'done'} onChange={(e) => void api(`/api/o/task/${s.id}`, { method: 'PATCH', json: { status: e.target.checked ? 'done' : 'open' } }).then(() => { void subtasks.refetch(); onChanged(); })} disabled={!editable} aria-label={`Complete ${s.subject}`} />
                <button type="button" className={`tk-item-text${s.status === 'done' ? ' tk-struck' : ''}`} onClick={() => onOpenTask(s.id)}>{s.subject}</button>
                <span className="tk-subtask-meta">{s.due_date && <span>{dayjs(s.due_date).format('MMM D')}</span>}{s.assignee_id && <Tooltip title={personName(s.assignee_id)}><Avatar size={20} className="ss-avatar">{initials(personName(s.assignee_id))}</Avatar></Tooltip>}</span>
              </div>
            ))}
          </div>
          {can('task.create') && <Input size="small" prefix={<PlusOutlined />} placeholder="Add subtask" value={newSub} onChange={(e) => setNewSub(e.target.value)} onPressEnter={() => void addSub()} aria-label="Add subtask" />}

          <Divider />
          <Tabs size="small" items={[
            { key: 'comments', label: `Comments${comments.length ? ` (${comments.length})` : ''}`, children: (
              <div className="tk-comments">
                <Mentions value={comment} onChange={setComment} rows={2} placeholder="Comment" aria-label="Comment" prefix="@"
                  options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: `[${p.name}](${p.id})`, label: p.title ? `${p.name} · ${p.title}` : p.name, key: p.id }))}
                  filterOption={(input, option) => String((option as { label?: unknown } | undefined)?.label ?? '').toLowerCase().includes(input.toLowerCase())} />
                <Button type="primary" size="small" onClick={() => void postComment()} disabled={!comment.trim()} loading={posting} className="tk-post">Post</Button>
                {comments.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No comments yet" /> : comments.map((a) => (
                  <div key={a.id} className="tk-comment-row">
                    <Avatar size={28} className="ss-avatar">{initials(a.user_name ?? '?')}</Avatar>
                    <div><Typography.Text strong>{a.user_name ?? 'Unknown'}</Typography.Text> <Typography.Text type="secondary" title={when(a.occurred_at)}>{fromNow(a.occurred_at)}</Typography.Text><div><CommentText text={a.body ?? a.subject ?? ''} /></div></div>
                  </div>
                ))}
              </div>
            ) },
            { key: 'history', label: 'History', children: (
              <div className="tk-history">
                {(history.data?.entries ?? []).length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No changes yet" /> : history.data!.entries.map((h) => (
                  <div key={h.id} className="tk-history-row"><Typography.Text type="secondary">{when(h.at)}</Typography.Text><span><strong>{h.user_name ?? 'System'}</strong> {describeChanges(h) ?? h.summary ?? h.action}{h.reason ? ` (${h.reason})` : ''}</span></div>
                ))}
              </div>
            ) },
          ]} />
          <Typography.Paragraph type="secondary" className="tk-note ss-gap-top">
            Created {t.created_at ? when(t.created_at) : ''}{createdBy ? ` by ${createdBy}` : t.source ? ` by ${sourceLabel(t.source)?.toLowerCase()}` : ''}{done && t.completed_at ? ` · completed ${when(t.completed_at)}${t.completed_by ? ` by ${personName(t.completed_by)}` : ''}` : ''}
          </Typography.Paragraph>
        </div>
      )}
      {stepOpen && step.data?.stepId && (
        <StepDrawer stepId={step.data.stepId} onClose={() => { setStepOpen(false); void task.refetch(); void client.invalidateQueries({ queryKey: ['records', 'task'] }); onChanged(); }} actions={stepActions} canEdit={step.data.subject ? can(`${step.data.subject.object}.edit`) : false} recordLink={step.data.subject ? { to: recordPath(step.data.subject.object, step.data.subject.id), label: 'Open case' } : undefined} />
      )}
      {/* The step's Complete, Skip and Hand over dialogs. */}
      {stepActions.element}
      <Modal open={cancelOpen} title="Cancel task?" okText="Cancel task" okButtonProps={{ danger: true, disabled: cancelReason.trim().length < 3 }} cancelText="Keep"
        onOk={() => { void save({ status: 'cancelled', status_detail: null, cancel_reason: cancelReason.trim() }, 'Canceled'); setCancelOpen(false); }} onCancel={() => setCancelOpen(false)} destroyOnHidden>
        <Input.TextArea autoFocus value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={250} placeholder="Reason" aria-label="Cancellation reason" />
      </Modal>
    </Drawer>
  );
}

/** A search-as-you-type picker for one related record, using the record type's lookup. */
function LookupSelect({ object, value, label, placeholder, disabled, onChange, ariaLabel, filter, link, onOpen }: {
  object: string; value: string | null; label?: string | null; placeholder: string; disabled?: boolean; onChange: (id: string | null) => void; ariaLabel: string;
  filter?: { field: string; value: string }; link?: boolean; onOpen?: (id: string) => void;
}) {
  const [term, setTerm] = useState('');
  const params = new URLSearchParams({ q: term, limit: '20', ...(filter ? { filters: JSON.stringify([{ field: filter.field, op: 'eq', value: filter.value }]) } : {}) });
  const { data, isFetching } = useQuery({ queryKey: ['lookup', object, term, filter?.value], queryFn: () => api<{ options: Array<{ id: string; name: string; subtitle?: string | null }> }>(`/api/o/${object}/lookup?${params}`), enabled: term.length >= 1 || Boolean(filter), staleTime: 30_000 });
  const options = [...(value && !data?.options.some((o) => o.id === value) ? [{ value, label: label ?? 'Selected' }] : []), ...(data?.options ?? []).map((o) => ({ value: o.id, label: o.subtitle ? `${o.name} · ${o.subtitle}` : o.name }))];
  return (
    <Space size={4} className="tk-lookup">
      <Select size="small" allowClear showSearch={{ filterOption: false, onSearch: setTerm }} value={value ?? undefined} placeholder={placeholder} onChange={(v) => onChange(v ?? null)} options={options} loading={isFetching} disabled={disabled} aria-label={ariaLabel} className="tk-field" notFoundContent={term ? 'No matches' : 'Search'} />
      {value && link && <Link to={recordPath(object, value)} aria-label={`Open ${ariaLabel.toLowerCase()}`}><LinkOutlined /></Link>}
      {value && onOpen && <Button type="link" size="small" icon={<LinkOutlined />} aria-label={`Open ${ariaLabel.toLowerCase()}`} onClick={() => onOpen(value)} />}
    </Space>
  );
}

const PRESETS: Array<{ key: string; label: string; rule: string | null }> = [
  { key: 'none', label: 'Does not repeat', rule: null }, { key: 'daily', label: 'Every day', rule: 'FREQ=DAILY;INTERVAL=1' }, { key: 'weekdays', label: 'Every weekday', rule: 'FREQ=WEEKDAYS;INTERVAL=1' },
  { key: 'weekly', label: 'Every week', rule: 'FREQ=WEEKLY;INTERVAL=1' }, { key: 'biweekly', label: 'Every 2 weeks', rule: 'FREQ=WEEKLY;INTERVAL=2' }, { key: 'monthly', label: 'Every month', rule: 'FREQ=MONTHLY;INTERVAL=1' },
  { key: 'quarterly', label: 'Every 3 months', rule: 'FREQ=MONTHLY;INTERVAL=3' }, { key: 'yearly', label: 'Every year', rule: 'FREQ=YEARLY;INTERVAL=1' },
];

/** Repeat presets plus a custom rule: every N days/weeks/months on chosen weekdays, from the due date or from completion. */
function RepeatPicker({ value, onChange, disabled }: { value: string | null; onChange: (rule: string | null) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<RepeatRule>(() => parseRepeat(value) ?? { freq: 'WEEKLY', interval: 1, byDay: [], byMonthDay: null, from: 'DUE', until: null });
  const preset = PRESETS.find((p) => p.rule === value)?.key ?? (value ? 'custom' : 'none');
  const custom = (
    <div className="tk-repeat">
      <Space wrap>
        <span>Every</span>
        <InputNumber size="small" min={1} max={99} value={draft.interval} onChange={(v) => setDraft({ ...draft, interval: Number(v ?? 1) })} aria-label="Interval" className="tk-number" />
        <Select size="small" value={draft.freq === 'WEEKDAYS' ? 'DAILY' : draft.freq} onChange={(f) => setDraft({ ...draft, freq: f })} options={[{ value: 'DAILY', label: draft.interval === 1 ? 'day' : 'days' }, { value: 'WEEKLY', label: draft.interval === 1 ? 'week' : 'weeks' }, { value: 'MONTHLY', label: draft.interval === 1 ? 'month' : 'months' }, { value: 'YEARLY', label: draft.interval === 1 ? 'year' : 'years' }]} aria-label="Unit" />
      </Space>
      {draft.freq === 'WEEKLY' && draft.from === 'DUE' && (
        <div className="tk-weekdays" role="group" aria-label="On these days">
          {WEEKDAY_SHORT.map((d, i) => <Button key={i} size="small" shape="circle" type={draft.byDay.includes(i) ? 'primary' : 'default'} aria-label={WEEKDAY_NAMES[i]} aria-pressed={draft.byDay.includes(i)} onClick={() => setDraft({ ...draft, byDay: draft.byDay.includes(i) ? draft.byDay.filter((x) => x !== i) : [...draft.byDay, i].sort() })}>{d}</Button>)}
        </div>
      )}
      {draft.freq === 'MONTHLY' && draft.from === 'DUE' && <Space><span>On day</span><InputNumber size="small" min={1} max={31} value={draft.byMonthDay} placeholder="Same" onChange={(v) => setDraft({ ...draft, byMonthDay: v ? Number(v) : null })} aria-label="Day of the month" className="tk-number" /></Space>}
      <Radio.Group size="small" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} options={[{ value: 'DUE', label: 'From due date' }, { value: 'DONE', label: 'From completion date' }]} />
      <Space><span>Until</span><DatePicker size="small" value={draft.until ? dayjs(draft.until) : null} onChange={(d) => setDraft({ ...draft, until: d ? d.format('YYYY-MM-DD') : null })} placeholder="No end" aria-label="Repeat until" /></Space>
      <Space><Button size="small" onClick={() => setOpen(false)}>Cancel</Button><Button size="small" type="primary" onClick={() => { onChange(formatRepeat(draft)); setOpen(false); }}>Save</Button></Space>
    </div>
  );
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={[]} content={custom} title="Custom repeat" placement="bottomLeft">
      <Select size="small" value={preset} disabled={disabled} className="tk-field" aria-label="Repeats" onChange={(k) => { if (k === 'custom') { setOpen(true); return; } onChange(PRESETS.find((p) => p.key === k)?.rule ?? null); }}
        options={[...PRESETS.map((p) => ({ value: p.key, label: p.label })), { value: 'custom', label: preset === 'custom' ? describeRepeat(value) : 'Custom…' }]} />
    </Popover>
  );
}
