// One task: change anything inline, tick and edit a checklist, open subtasks, comment with @mentions, and
// see its history. A task made by a workflow shows its step: finishing the step (with its outcome and
// evidence) finishes the task and moves the member's workflow on.
import { MoreActions } from '../../ui/Page';
import { useRecordOffers } from '../../platform/RecordOffers';
import { Presence } from '../../platform/Presence';
import { TaskWait } from './TaskWait';
import { TaskCover } from './TaskCover';
import { DateInput } from '../../platform/FieldInput';
import { ArrowDownOutlined, ArrowUpOutlined, BranchesOutlined, CheckOutlined, DeleteOutlined, LinkOutlined, PlusOutlined, PrinterOutlined, RetweetOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Avatar, Button, Checkbox, Divider, Drawer, Dropdown, Empty, Input, InputNumber, Modal, Popover, Radio, Select, Skeleton, Space, Tabs, Tag, Tooltip, Typography } from 'antd';
import { DatePicker, TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { Changes, type HistoryEntry } from '../../platform/Changes';
import { formatPhone, fromNow, initials, agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { usePickLabel } from '../clinical/shared';
import { listRecords, useRecord } from '../../lib/records';
import { phoneNotes } from '../../lib/phone-note';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { EditableValue, isFilled } from '../../platform/RecordDetails';
import type { RecordRow } from '../../lib/types';
import { StepDrawer } from '../workflow/runtime/StepDrawer';
import { useStepActions } from '../workflow/runtime/StepActions';
import { describeRepeat, formatRepeat, parseRepeat, isSafety, sourceLabel, WEEKDAY_NAMES, WEEKDAY_SHORT, type RepeatRule, type TaskRow, complianceTarget, useOff } from './taskUtils';
import { useRun } from './run';
import { NoteEditor } from '../../platform/NoteEditor';
import { Edited, Files, resolveNote, type Said, Talk, useNotTold, Versions, Words } from '../../platform/Talk';
import { htmlToText, RichTextEditor, RichTextView, textToHtml, type Choice } from '../../lib/richtext';
import { TaskCrisis } from '../crisis/CrisisMark';
import { findRecords } from '../../lib/lookup';
import { uploadFile } from '../documents/api';
import { WriteWithAi } from '../ai/WriteWithAi';
import { StartSigningButton } from '../documents/sign/StartSigning';
import { dateFormats } from '../../lib/dates-input';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Notice } from '../../ui/Page';
import { MAY_BE_DELETED, useAskAdmin } from '../../platform/denied';
import { searchBox } from '../../ui/Choose';
import { RecordFiles } from '../documents/files/RecordFiles';
import { act } from '../documents/api';
import { CopyTask } from './CopyTask';

interface ChecklistItem { id: string; text: string; done: boolean }
interface ActivityEntry extends Said { type: string; subject: string | null; created_at: string; updated_at: string; meta?: { rich?: string } | null }

const tokens = /@\[([^\]]+)\]\(([^)]+)\)/g;
/** A comment's words with the colleagues it names standing out. Older comments carry "@[Name](id)" instead of marks. */

/** A task that is closed to this person or gone says which, and whom to ask; only a failure offers another try (TASK-015, SCRM-210). */
function Unavailable({ error, retry }: { error: Error | null; retry: () => void }) {
  const askAdmin = useAskAdmin(); const status = error instanceof ApiError ? error.status : 0;
  if (status === 403) return <Alert type="warning" showIcon title={error!.message} description={askAdmin} />;
  if (status === 404) return <Alert type="warning" showIcon title="Task not found" description={MAY_BE_DELETED} />;
  return <Alert type="error" showIcon title="Task could not be loaded." action={<Button size="small" onClick={retry}>Try again</Button>} />;
}

/** Saved when the box is left or on Enter, so that a number is never stored half typed. */
function Estimate({ minutes, save, disabled }: { minutes: number | null; save: (minutes: number | null) => void; disabled: boolean }) {
  const [typed, setTyped] = useState<number | null>(minutes); const done = () => { if (typed !== minutes) save(typed); };
  return <InputNumber size="small" min={0} max={2400} precision={0} step={15} value={typed} onChange={(v) => setTyped(v)} onBlur={done} onPressEnter={(e) => (e.target as HTMLInputElement).blur()} onStep={(v) => save(Number(v))} suffix="min" disabled={disabled} aria-label="Estimated minutes" className="tk-number" />;
}

export function TaskDrawer({ taskId, onClose, onChanged, onOpenTask, onDeleted }: { taskId: string | null; onClose: () => void; onChanged: () => void; onOpenTask: (id: string) => void; onDeleted: (task: TaskRow) => void }) {
  const offers = useRecordOffers('task', taskId);
  const { meta, picklist, can, personName } = useMeta();
  const def = meta.objects.find((o) => o.key === 'task');
  const { message, modal } = App.useApp();
  const phone = useSize() === 'phone';
  const client = useQueryClient(); const navigate = useNavigate();
  const { run, id: runs, next, stop } = useRun(); const inRun = run && runs === taskId;
  const tz = meta.agency.timezone;
  const task = useQuery({ queryKey: ['record', 'task', taskId], queryFn: () => api<TaskRow>(`/api/o/task/${taskId}`), enabled: Boolean(taskId), retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 });
  const off = useOff(task.data?.due_date ?? null);
  const proof = useQuery({ queryKey: ['records', 'note', 'from-task', taskId], queryFn: () => listRecords('note', { filters: [{ field: 'from_task_id', op: 'eq', value: taskId }], pageSize: 20 }), enabled: Boolean(taskId) && can('note.view') && task.data?.status === 'done' });
  const t = task.data;
  const subtasks = useQuery({ queryKey: ['records', 'task', 'subtasks', taskId], queryFn: () => listRecords('task', { filters: [{ field: 'parent_task_id', op: 'eq', value: taskId }], sort: [{ field: 'position', dir: 'asc' }, { field: 'created_at', dir: 'asc' }], pageSize: 100 }), enabled: Boolean(taskId) });
  const activity = useQuery({ queryKey: ['activity', 'task', taskId], queryFn: () => api<{ entries: ActivityEntry[] }>(`/api/o/task/${taskId}/activity`), enabled: Boolean(taskId) });
  const history = useQuery({ queryKey: ['history', 'task', taskId], queryFn: () => api<{ entries: HistoryEntry[] }>(`/api/o/task/${taskId}/history`), enabled: Boolean(taskId) });
  const step = useQuery({ queryKey: ['workflow', 'step-by-task', taskId], queryFn: () => api<{ stepId: string | null; subject?: { object: string; id: string }; canOverride?: boolean; open?: { label: string; path: string } | null; asksSent?: string | null; /** A person finishes the step in its panel. */ here?: boolean }>(`/api/workflow/steps/by-task/${taskId}`), enabled: Boolean(taskId && t?.source === 'workflow') });
  const [stepOpen, setStepOpen] = useState(false);
  const stepActions = useStepActions(step.data?.canOverride === true);
  const [subject, setSubject] = useState('');
  const [newItem, setNewItem] = useState('');
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [newSub, setNewSub] = useState('');
  const [posted, setPosted] = useState(0);
  const [editingComment, setEditingComment] = useState<string | null>(null); const [versions, setVersions] = useState<string | null>(null); const notTold = useNotTold();
  const [rich, setRich] = useState('');
  const [copying, setCopying] = useState(false);
  // Fields brought in with "Add field", for the task that is open.
  const [addedFor, setAddedFor] = useState<{ id: string | null; labels: string[] }>({ id: null, labels: [] });
  const added = addedFor.id === taskId ? addedFor.labels : [];
  const setAdded = (labels: string[]) => setAddedFor({ id: taskId, labels });
  // Set from the blocking side: the other task then waits on this one (TASK-031).
  const blocks = async (other: string | null) => {
    if (!other || !t) return;
    try { await api(`/api/o/task/${other}`, { method: 'PATCH', json: { blocked_by_id: t.id } }); message.success('That task now waits on this one'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  // The last day that a plan or a rule sets. A later day is not saved: it stands in the field with the sentence beside it until another one is chosen.
  const [tooLate, setTooLate] = useState<{ id: string | null; day: string } | null>(null); const chosen = tooLate && tooLate.id === taskId ? tooLate.day : null;
  const limit = useQuery({ queryKey: ['record', 'task', taskId, 'limit'], queryFn: () => act<{ date: string | null; words: string | null }>('show_task_limit', { task_id: taskId }), enabled: Boolean(taskId) });
  const blocker = useQuery({ queryKey: ['record', 'task', t?.blocked_by_id ?? null], queryFn: () => api<TaskRow>(`/api/o/task/${t!.blocked_by_id}`), enabled: Boolean(t?.blocked_by_id), retry: false });
  const fromNote = useQuery({ queryKey: ['tasks', 'step-note', taskId], queryFn: () => act<{ note_id: string | null }>('get_step_note', { task_id: taskId! }), enabled: Boolean(t?.source_key?.startsWith('note_step:')) }).data?.note_id;
  const [checklist, setChecklistState] = useState<ChecklistItem[]>([]);
  useEffect(() => { if (t) { setSubject(t.subject ?? ''); setRich(typeof t.description_rich === 'string' ? t.description_rich : textToHtml(t.description ?? '')); setChecklistState(Array.isArray(t.checklist) ? (t.checklist as ChecklistItem[]) : []); } }, [t]);
  const editable = can('task.edit');
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: off(p.id, p.title ? `${p.name} · ${p.title}` : p.name) }));
  // What "@" offers in the description: colleagues at once, members and tasks as the server finds them for this person (TASK-009).
  const word = (name: string) => name.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const mentionable: Choice[] = meta.people.filter((p) => p.status === 'active').map((p) => ({ key: p.id, label: p.name, more: p.title ?? undefined, text: `@${p.name}`, html: `<span data-ref="user:${p.id}">@${word(p.name)}</span>` }));
  const findMentions = async (q: string): Promise<Choice[]> => (await Promise.all((['member', 'task'] as const).filter((object) => can(`${object}.view`)).map(async (object) =>
    (await findRecords(object, { q, limit: 4 })).options.map((o) => ({ key: o.id, label: o.name, more: object === 'member' ? 'Member' : 'Task', text: '', html: `<a data-ref="${object}:${o.id}">@${object}</a>` }))))).flat();
  const addPicture = async (file: File) => {
    const stored = (await uploadFile('/api/documents/upload', file, { object: 'task', record_id: taskId!, on_duplicate: 'keep_both' }, () => undefined).done).results?.[0];
    if (!stored?.document) throw new Error(stored?.message ?? 'The file could not be stored. Try again.');
    return stored.document.id;
  };

  const save = async (values: Record<string, unknown>, done?: string) => {
    if (!t) return;
    try { await api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }); if (inRun && ['done', 'cancelled'].includes(String(values.status))) { onChanged(); next(values.status === 'done'); return; } if (done) void message.success(done); void task.refetch(); void history.refetch(); onChanged(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); void task.refetch(); }
  };
  // Status: the five fixed ones, with the agency's own statuses (Task settings) listed under the one they belong to.
  const setup = useQuery({ queryKey: ['tasks', 'setup'], queryFn: () => api<{ statuses: Array<{ key: string; label: string; category: string; active: boolean }> }>('/api/tasks/setup') });
  // Completing and canceling are offered only to a role that may (TASK-241); what the task already is stays shown.
  const fixed = (picklist('task_status')?.options ?? []).filter((o) => o.value === t?.status || ((o.value !== 'done' || can('task.complete')) && (o.value !== 'cancelled' || can('task.cancel'))));
  const statusOptions = fixed.map((o) => {
    const own = (setup.data?.statuses ?? []).filter((x) => x.category === o.value && (x.active || x.key === t?.status_detail));
    return own.length ? { label: o.label, options: [{ value: o.value, label: o.label }, ...own.map((x) => ({ value: `detail:${x.key}`, label: x.label }))] } : { value: o.value, label: o.label };
  });
  const [covering, setCovering] = useState(false);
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
  const moveSub = async (i: number, by: -1 | 1) => {
    if (!t) return;
    const ids = (subtasks.data?.records ?? []).map((x) => String(x.id));
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    try { await api(`/api/tasks/${t.id}/subtask-order`, { method: 'PUT', json: { ids } }); void subtasks.refetch(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not move.'); }
  };
  const addSub = async () => {
    if (!t || !newSub.trim()) return;
    try { await api('/api/o/task', { json: { subject: newSub.trim(), parent_task_id: t.id, assignee_id: t.assignee_id ?? meta.user.id, member_id: t.member_id, episode_id: t.episode_id, status: 'open' } }); setNewSub(''); void subtasks.refetch(); onChanged(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); }
  };
  const postComment = async (note: { rich: string; files?: string[]; mentions: string[] }) => {
    if (!t) return;
    const r = await api<{ not_told?: string[] }>(`/api/tasks/${t.id}/comments`, { json: note });
    notTold(r.not_told);
    setPosted((n) => n + 1); void activity.refetch();
  };
  const remove = async () => {
    if (!t) return;
    try { await api(`/api/o/task/${t.id}`, { method: 'DELETE' }); onDeleted(t); onClose(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not delete.'); }
  };
  const saveComment = async (id: string, note: { rich: string; mentions: string[] }) => {
    notTold((await api<{ not_told?: string[] }>(`/api/activity/${id}`, { method: 'PATCH', json: { rich: note.rich, mentions: note.mentions } })).not_told); setEditingComment(null); void activity.refetch();
  };
  // Somebody left for good: what is still booked or to do is shown first, and canceled together, with no message to them.
  const cancelLeft = async (id: string) => {
    try {
      const open = await act<{ visits: string[]; tasks: string[] }>('get_left_open', { task_id: id });
      if (!open.visits.length && !open.tasks.length) { void message.info('No booked visits or open tasks are left'); return; }
      modal.confirm({
        title: 'Cancel these visits and tasks?', okText: 'Cancel them', cancelText: 'Keep them', okButtonProps: { danger: true },
        content: <><ul>{[...open.visits.map((v) => `Visit: ${v}`), ...open.tasks.map((x) => `Task: ${x}`)].map((line, i) => <li key={i}>{line}</li>)}</ul><p>No message goes to the member or family.</p></>,
        onOk: async () => {
          const done = await act<{ visits: number; tasks: number; kept: string[] }>('cancel_left_open', { task_id: id });
          if (done.kept.length) modal.warning({ title: 'Some could not be canceled', content: <ul>{done.kept.map((k) => <li key={k}>{k}</li>)}</ul> });
          else void message.success(`Canceled ${done.visits} visit${done.visits === 1 ? '' : 's'} and ${done.tasks} task${done.tasks === 1 ? '' : 's'}`);
          void task.refetch();
        },
      });
    } catch (e) { void message.error((e as Error).message); }
  };

  const deleteComment = (id: string) => modal.confirm({
    title: 'Delete this comment?', content: 'Its replies and reactions go with it.', okText: 'Delete comment', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`/api/activity/${id}`, { method: 'DELETE' }); void activity.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not delete.'); } },
  });
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(`${window.location.origin}/tasks?task=${t!.id}`); void message.success('Link copied'); }
    catch { void message.error('The browser did not allow copying.'); }
  };
  const labels = (t?._labels ?? {}) as Record<string, string | null>;
  const fromWorkflow = t?.source === 'workflow'; const safety = Boolean(t && isSafety(t));
  const done = t?.status === 'done';
  // A step that only its record finishes opens the page of that record.
  const work = fromWorkflow && !done && step.data?.here === false ? step.data.open ?? null : null;
  const comments = (activity.data?.entries ?? []).filter((a) => a.type === 'comment' || a.type === 'note');
  const createdBy = t?.created_by ? meta.people.find((p) => p.id === t.created_by)?.name : null;
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const links = t ? (['referral_id', 'authorization_id', 'claim_id', 'lead_id', 'organization_id', 'contact_id', 'opportunity_id'] as const).filter((k) => t[k]).map((k) => ({ key: k, object: k.replace(/_id$/, ''), id: t[k] as string, label: labels[k] ?? k.replace(/_id$/, '') })) : [];

  const number = t?.number ? String(t.number).replace(/^T-0*/, 'T-') : null;
  const menu = t ? [
    { key: 'link', icon: <LinkOutlined />, label: 'Copy link' },
    ...(can('feature.print') ? [{ key: 'print', icon: <PrinterOutlined />, label: 'Print task' }] : []),
    ...(editable ? [{ key: 'cover', icon: <Icon name="file" />, label: 'Card picture' }] : []),
    ...(t.member_id && can('member.edit') ? [{ key: 'ask', icon: <Icon name="inbox" />, label: <Link to={`/o/member/${t.member_id}?tab=member-app&ask=${t.id}`}>Ask the member</Link> }] : []),
    ...(can('task.create') && !fromWorkflow ? [{ key: 'copy', icon: <Icon name="copy" />, label: 'Copy task' }] : []),
    ...(editable && can('task.delete') && !fromWorkflow ? [{ type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, label: 'Delete task', danger: true }] : []),
  ] : [];
  const waiting = blocker.data && !['done', 'cancelled'].includes(blocker.data.status) ? blocker.data : null;

  const go = (to: string) => { onClose(); void navigate(to); };
  return (
    <Drawer open={Boolean(taskId)} onClose={onClose} size={phone ? '100%' : 640} destroyOnHidden title={number ? <span className="tk-number-title">{number}</span> : <span className="ss-sr-only">Task details</span>} closable className="tk-drawer ss-asks" aria-label={t ? `Task: ${t.subject}` : 'Task'}
      extra={t ? (
        <Space>
          <MoreActions folded={offers.menu} items={menu!.map((i) => (i && 'label' in i ? { ...i, onClick: () => { const key = String(i.key); if (key === 'link') void copyLink(); else if (key === 'print') window.print(); else if (key === 'cover') setCovering(true); else if (key === 'copy') setCopying(true); else if (key !== 'ask') void remove(); } } : i))} />
          {editable && (done || fromWorkflow || can('task.complete')) && (
            <Button type={done || safety ? 'default' : 'primary'} icon={work ? undefined : <CheckOutlined />} autoFocus={Boolean(inRun)} onClick={() => (work ? go(work.path) : fromWorkflow ? setStepOpen(true) : void save({ status: done ? 'open' : 'done' }, done ? 'Reopened' : 'Completed'))}>
              {work ? work.label : fromWorkflow ? (step.data?.asksSent ? 'Answer' : 'Complete step') : done ? 'Reopen' : 'Mark complete'}
            </Button>
          )}
        </Space>
      ) : null}>
      {task.isLoading ? <Skeleton active /> : task.error || !t ? <Unavailable error={task.error} retry={() => void task.refetch()} /> : (
        <div className="tk-detail">
          {offers.banner}
          {inRun && <div className="tk-run is-inside"><span className="tk-run-at">{run.at + 1} of {run.ids.length}</span><span className="tk-run-do"><Button onClick={() => next(false)}>Skip</Button><Button type="text" onClick={() => { stop(); onClose(); }}>End</Button></span></div>}
          {(t.source || t.recurrence) && (
            <div className="tk-detail-head">
              {t.source && sourceLabel(t.source) && <Tag icon={fromWorkflow ? <BranchesOutlined /> : undefined}>{sourceLabel(t.source)}</Tag>}
              {t.recurrence && <Tag icon={<RetweetOutlined />}>{describeRepeat(t.recurrence)}</Tag>}
            </div>
          )}
          <Input.TextArea variant="borderless" className="tk-detail-title" value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={() => subject.trim() && subject !== t.subject && void save({ subject: subject.trim() })} autoSize maxLength={255} aria-label="Task title" disabled={!editable} />
          <Notice of={[
            waiting && { tone: 'warn' as const, title: `Waiting on: ${waiting.subject}`, action: <Button size="small" onClick={() => onOpenTask(waiting.id)}>Open task</Button> },
            !done && t.status !== 'cancelled' && /^(episode:[0-9a-f-]{36}:(death|left)|member:[0-9a-f-]{36}:left)$/.test(t.source_key ?? '') && can('task.edit') ? { tone: 'warn' as const, title: 'Visits and tasks may still be open', action: <Button size="small" onClick={() => void cancelLeft(t.id)}>Cancel visits and tasks</Button> } : null,
            fromNote ? { tone: 'info' as const, title: 'Next step from a note', action: <Link to={`/notes/${fromNote}`}><Button size="small">Open note</Button></Link> } : null,
            fromWorkflow && step.data?.stepId ? { tone: 'info' as const, title: 'Workflow step', action: <Button size="small" onClick={() => setStepOpen(true)}>Open step</Button> } : null,
            complianceTarget(t.source_key, t.member_id) ? { tone: 'info' as const, title: t.source_key?.startsWith('card_scan:') ? 'Insurance card' : t.source_key?.startsWith('todo') ? 'Member website to-do' : ['Billing', 'Eligibility', 'Foster care', 'Medications', 'Orders', 'Prescribing', 'Assessment', 'Plan form'].includes(String(t.source)) ? String(t.source) : t.source === 'Member website' ? 'Medications' : 'Compliance', action: <Link to={complianceTarget(t.source_key, t.member_id)!}><Button size="small">Open item</Button></Link> } : null,
          ]} />
          {safety && <TaskCrisis taskId={t.id} onChanged={() => void task.refetch()} />}
          {safety && <RichTextView html={rich} />}
          {editable && !done && !safety && t.status !== 'cancelled' && <div className="tk-wait"><TaskWait taskId={t.id} size="small" overdue={Boolean(t.due_date) && String(t.due_date).slice(0, 10) < agencyToday()} onDone={() => void task.refetch()} /></div>}
          {t.member_id && can('member.view') && <MemberWork task={t} />}
          {editable && !done && !safety && t.status !== 'cancelled' && t.member_id && can('member.view') && <div className="tk-wait"><StartSigningButton memberId={t.member_id} object="task" recordId={t.id} size="small">Request signature</StartSigningButton></div>}
          {(() => {
            // Filled fields stand in the panel; an empty one comes in from "Add field" (design rules: no rows of empty values).
            const fields: Array<{ label: string; set: boolean; when?: boolean; node: ReactNode }> = [
              { label: 'Status', set: Boolean(true), node: <div><dt>Status</dt><dd><Select size="small" value={t.status_detail ? `detail:${String(t.status_detail)}` : t.status} onChange={(v: string) => changeStatus(v)} options={statusOptions} className="tk-field" disabled={!editable} aria-label="Status" />
              {t.status === 'cancelled' && t.cancel_reason ? <Typography.Text type="secondary" className="tk-cancel-reason">Canceled: {String(t.cancel_reason)}</Typography.Text> : null}</dd></div> },
              { label: 'Assigned to', set: Boolean(true), node: <div><dt>Assigned to</dt><dd><Select size="small" showSearch={searchBox(people.length)} allowClear value={t.assignee_id ?? undefined} placeholder="Unassigned" onChange={(v) => void save({ assignee_id: v ?? null })} options={can('task.assign') ? people : people.filter((p) => p.value === meta.user.id || p.value === t.assignee_id)} className="tk-field" disabled={!editable} aria-label="Assigned to" /></dd></div> },
              { label: 'Due', set: Boolean(true), node: <div><dt>Due</dt><dd className="tk-due-cell"><DatePicker size="small" value={chosen ? dayjs(chosen) : t.due_date ? dayjs(t.due_date) : null} status={chosen ? 'error' : undefined} onChange={(d) => { const day = d ? d.format('YYYY-MM-DD') : null; if (day && limit.data?.date && day > limit.data.date) { setTooLate({ id: taskId ?? null, day }); return; } setTooLate(null); void save({ due_date: day }); }} format={['ddd, MMM D, YYYY', 'M/D/YYYY', 'YYYY-MM-DD']} disabled={!editable} aria-label="Due date" className="tk-date" /><TimePicker size="small" use12Hours format="h:mm a" minuteStep={15} value={t.due_time ? dayjs(`2000-01-01T${t.due_time}`) : null} onChange={(d) => void save({ due_time: d ? d.format('HH:mm') : null })} placeholder="Time" disabled={!editable} aria-label="Due time" className="tk-time" />{limit.data?.words ? <span className={`tk-basis${chosen ? ' is-late' : ''}`} role={chosen ? 'alert' : undefined}>{limit.data.words}{chosen && `. Not saved: the task is still due ${t.due_date ? formatDate(t.due_date) : 'on no day'}.`}</span> : t.due_date_basis ? <span className="tk-basis">{String(t.due_date_basis)}</span> : null}{t.working_date ? <span className="tk-basis">Extended to {formatDate(String(t.working_date))}{t.extension_reason ? `: ${String(t.extension_reason)}` : ''}</span> : null}</dd></div> },
              { label: 'Snoozed until', set: Boolean(t.snoozed_until), when: Boolean(t.snoozed_until && String(t.snoozed_until).slice(0, 10) > agencyToday()), node: <div><dt>Snoozed until</dt><dd>{formatDate(String(t.snoozed_until))}</dd></div> },
              { label: 'Remind me', set: Boolean(t.remind_at), node: <div><dt>Remind me</dt><dd><DateInput size="small" showTime value={t.remind_at ? String(t.remind_at) : undefined} onChange={(d) => void save({ remind_at: d }, d ? 'Reminder set' : 'Reminder removed')} disabled={!editable} placeholder="No reminder" aria-label="Remind me" className="tk-date" /></dd></div> },
              { label: 'Repeats', set: Boolean(t.recurrence), node: <div><dt>Repeats</dt><dd><RepeatPicker value={t.recurrence} disabled={!editable || fromWorkflow} onChange={(v) => void save({ recurrence: v }, v ? 'Repeat set' : 'Repeat removed')} /></dd></div> },
              // Whose date it is: the plan's or the state's deadline says so, with where it comes from (TASK-161).
              { label: 'Deadline', set: true, when: Boolean(t.deadline_label), node: <div><dt>Deadline</dt><dd>{t.deadline_label as string}<small className="tk-rests">{t.deadline_source as string}</small></dd></div> },
              { label: 'Priority', set: Boolean(true), node: <div><dt>Priority</dt><dd><Select size="small" value={t.priority ?? 'normal'} onChange={(v) => void save({ priority: v })} options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Priority" /></dd></div> },
              { label: 'Type', set: Boolean(t.type && t.type !== 'to_do'), node: <div><dt>Type</dt><dd><Select size="small" value={t.type ?? undefined} onChange={(v) => void save({ type: v })} options={(picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} className="tk-field" disabled={!editable} aria-label="Type" /></dd></div> },
              { label: 'Queue', set: Boolean(t.queue_id), node: <div><dt>Queue</dt><dd><LookupSelect object="task_queue" value={(t.queue_id as string | null) ?? null} label={labels.queue_id} placeholder="No queue" disabled={!editable} onChange={(v) => void save(v ? { queue_id: v } : { queue_id: null }, v ? 'Queue set' : 'Queue cleared')} ariaLabel="Queue" /></dd></div> },
              { label: 'Backup', set: Boolean(t.backup_assignee_id), node: <div><dt>Backup</dt><dd><Select size="small" showSearch={searchBox(people.length)} allowClear value={t.backup_assignee_id ?? undefined} placeholder="No backup" onChange={(v) => void save({ backup_assignee_id: v ?? null })} options={people} className="tk-field" disabled={!editable} aria-label="Backup" /></dd></div> },
              { label: 'Followers', set: Boolean(t.watcher_ids?.length), node: <div><dt>Followers</dt><dd><Select size="small" mode="multiple" showSearch={searchBox(people.length)} value={t.watcher_ids ?? []} placeholder="None" onChange={(v) => void save({ watcher_ids: v })} options={people} className="tk-field" disabled={!editable} aria-label="Followers" maxTagCount="responsive" /></dd></div> },
              { label: 'Start', set: Boolean(t.start_date), node: <div><dt>Start</dt><dd><DatePicker size="small" value={t.start_date ? dayjs(t.start_date) : null} onChange={(d) => void save({ start_date: d ? d.format('YYYY-MM-DD') : null })} format={dateFormats('ddd, MMM D, YYYY')} disabled={!editable} aria-label="Start date" placeholder="No start date" className="tk-date" /></dd></div> },
              { label: 'Estimate', set: Boolean(t.estimate_minutes), node: <div><dt>Estimate</dt><dd><Estimate key={String(t.estimate_minutes)} minutes={t.estimate_minutes ?? null} disabled={!editable} save={(estimate_minutes) => void save({ estimate_minutes })} /></dd></div> },
              { label: 'Labels', set: Boolean(t.labels?.length), node: <div><dt>Labels</dt><dd><Select size="small" mode="tags" value={t.labels ?? []} onChange={(v) => void save({ labels: v })} placeholder="Add labels" className="tk-field" disabled={!editable} aria-label="Labels" tokenSeparators={[',']} /></dd></div> },
              { label: 'Member', set: Boolean(t.member_id), node: <div><dt>Member</dt><dd><LookupSelect object="member" value={t.member_id} label={labels.member_id} placeholder="No member" disabled={!editable || fromWorkflow} onChange={(v) => void save({ member_id: v })} ariaLabel="Member" link /></dd></div> },
              { label: 'Episode', set: Boolean(t.episode_id), when: Boolean(t.episode_id || t.member_id), node: <div><dt>Episode</dt><dd><LookupSelect object="episode" value={t.episode_id} label={labels.episode_id} placeholder="No episode" disabled={!editable || fromWorkflow} onChange={(v) => void save({ episode_id: v })} ariaLabel="Episode" filter={t.member_id ? { field: 'member_id', value: t.member_id } : undefined} link /></dd></div> },
              { label: 'Waiting on', set: Boolean(t.blocked_by_id), node: <div><dt>Waiting on</dt><dd><LookupSelect object="task" value={t.blocked_by_id} label={labels.blocked_by_id} placeholder="None" disabled={!editable} onChange={(v) => void save({ blocked_by_id: v })} ariaLabel="Waiting on task" onOpen={onOpenTask} /></dd></div> },
              { label: 'Rule version', set: Boolean(t.rule_version), when: Boolean(t.rule_version), node: <div><dt>Rule version</dt><dd>{String(t.rule_version)}</dd></div> },
              { label: 'Blocks', set: false, node: <div><dt>Blocks</dt><dd><LookupSelect object="task" value={null} placeholder="Choose a task that waits on this one" disabled={!editable} onChange={(v) => void blocks(v)} ariaLabel="Blocks" /></dd></div> },
              // The agency's own fields, those for this type of task among them (TASK-007).
              ...(def?.fields ?? []).filter((f) => f.custom && (!f.visibleWhen || f.visibleWhen.in.includes((t as unknown as Record<string, unknown>)[f.visibleWhen.field] ?? null))).map((f) => ({ label: f.label, set: Boolean(f.visibleWhen || f.required || isFilled(t as unknown as RecordRow, f)), node: <div><dt>{f.label}</dt><dd>{editable && !f.readOnly ? <EditableValue def={def!} field={f} record={t as unknown as RecordRow} onOwner={() => undefined} /> : <FieldValue field={f} record={t as unknown as RecordRow} />}</dd></div> })),
            ];
            const here: Array<{ label: string; set: boolean; when?: boolean; node: ReactNode }> = fields.filter((x) => (x as { when?: boolean }).when !== false);
            const empty = here.filter((x) => !x.set && !added.includes(x.label));
            return (
              <>
                <dl className="tk-fields" data-saves-itself>
                  {here.filter((x) => x.set || added.includes(x.label)).map((x) => <Fragment key={x.label}>{x.node}</Fragment>)}
                  {links.length > 0 && <div><dt>Related</dt><dd><Space wrap>{links.map((l) => <Link key={l.key} to={recordPath(l.object, l.id)}><LinkOutlined /> {l.label}</Link>)}</Space></dd></div>}
                  {t.parent_task_id && <div><dt>Part of</dt><dd><Button type="link" size="small" className="tk-link" onClick={() => onOpenTask(t.parent_task_id!)}>{labels.parent_task_id ?? 'Parent task'}</Button></dd></div>}
                </dl>
                {editable && empty.length > 0 && (
                  <Dropdown trigger={['click']} menu={{ items: empty.map((x) => ({ key: x.label, label: x.label })), onClick: ({ key }) => setAdded([...added, key]) }}>
                    <Button type="link" size="small" className="tk-link tk-add-field" icon={<PlusOutlined />}>Add field</Button>
                  </Dropdown>
                )}
              </>
            );
          })()}
          {/* Of a safety task the reason, the words and the number stand first, as they were written. */}
          {!safety && (editable || rich.replace(/<(?!img|table)[^>]*>|&nbsp;|\s/g, '') !== '') && <Typography.Title level={5}>Description</Typography.Title>}
          {safety ? null : editable ? (
            <div onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !(e.relatedTarget as HTMLElement | null)?.closest?.('.ant-popover') && rich !== (typeof t.description_rich === 'string' ? t.description_rich : textToHtml(t.description ?? ''))) void save({ description_rich: rich }); }}>
              {/* Help with the words is offered while the description is running text, so that no table or picture is lost. */}
              <WriteWithAi textOnly place="task" recordId={t.id} memberId={t.member_id} field="description" name="Description" value={htmlToText(rich)} onChange={(v) => setRich(textToHtml(v))} label={<span />} off={/<(table|img|ul|ol|h3|pre)|data-ref/.test(rich)}>
                <RichTextEditor value={rich} onChange={setRich} placeholder="Description" ariaLabel="Description" minRows={2} suggest={[{ sign: '@', options: mentionable, find: findMentions }]} full={{ upload: can('document.create') ? addPicture : undefined }} />
              </WriteWithAi>
            </div>
          ) : <RichTextView html={rich} />}

          {(editable || checklist.length > 0) && <Typography.Title level={5} className="ss-gap-top">Checklist {checklist.length > 0 && <Typography.Text type="secondary">{checklist.filter((c) => c.done).length}/{checklist.length}</Typography.Text>}</Typography.Title>}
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

          {(can('task.create') || (subtasks.data?.records.length ?? 0) > 0) && <Typography.Title level={5} className="ss-gap-top">Subtasks {(subtasks.data?.records.length ?? 0) > 0 && <Typography.Text type="secondary">{subtasks.data!.records.filter((x) => x.status === 'done').length}/{subtasks.data!.records.length}</Typography.Text>}</Typography.Title>}
          <div className="tk-subtasks">
            {((subtasks.data?.records ?? []) as unknown as TaskRow[]).map((s, i, all) => (
              <div key={s.id} className="tk-subtask">
                <Checkbox checked={s.status === 'done'} onChange={(e) => void api(`/api/o/task/${s.id}`, { method: 'PATCH', json: { status: e.target.checked ? 'done' : 'open' } }).then(() => { void subtasks.refetch(); onChanged(); })} disabled={!editable} aria-label={`Complete ${s.subject}`} />
                <button type="button" className={`tk-item-text${s.status === 'done' ? ' tk-struck' : ''}`} onClick={() => onOpenTask(s.id)}>{s.subject}</button>
                <span className="tk-subtask-meta">{s.due_date && <span>{dayjs(s.due_date).format('MMM D')}</span>}{s.assignee_id && <Tooltip title={personName(s.assignee_id)}><span><Presence userId={s.assignee_id}><Avatar size={20} className="ss-avatar">{initials(personName(s.assignee_id))}</Avatar></Presence></span></Tooltip>}</span>
                {editable && all.length > 1 && (
                  <Space size={0}>
                    <Button size="small" type="text" icon={<ArrowUpOutlined />} aria-label={`Move ${s.subject} up`} disabled={i === 0} onClick={() => void moveSub(i, -1)} />
                    <Button size="small" type="text" icon={<ArrowDownOutlined />} aria-label={`Move ${s.subject} down`} disabled={i === all.length - 1} onClick={() => void moveSub(i, 1)} />
                  </Space>
                )}
              </div>
            ))}
          </div>
          {can('task.create') && <Input size="small" prefix={<PlusOutlined />} placeholder="Add subtask" value={newSub} onChange={(e) => setNewSub(e.target.value)} onPressEnter={() => void addSub()} aria-label="Add subtask" />}

          <Divider />
          <Tabs size="small" items={[
            { key: 'comments', label: `Comments${comments.length ? ` (${comments.length})` : ''}`, children: (
              <div className="tk-comments">
                {versions && <Versions id={versions} noun="comment" onClose={() => setVersions(null)} />}
                <NoteEditor key={`${t.id}-${posted}`} object="task" id={t.id} word="Comment" okText="Post" quiet attach onSave={postComment} />
                {comments.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No comments yet" /> : comments.map((a) => {
                  return (
                    <div key={a.id} className="tk-comment-row">
                      <Presence userId={a.user_id}><Avatar size={28} className="ss-avatar">{initials(a.user_name ?? '?')}</Avatar></Presence>
                      <div>
                        <div className="tk-comment-head">
                          <span><Typography.Text strong>{a.user_name ?? 'Unknown'}</Typography.Text> <Typography.Text type="secondary" title={when(a.occurred_at)}>{fromNow(a.occurred_at)}</Typography.Text><Edited of={a} onOpen={() => setVersions(a.id)} /></span>
                          {editingComment !== a.id && (
                            <Dropdown trigger={['click']} menu={{ items: [{ key: 'resolve', label: a.resolved_at ? 'Reopen' : 'Resolve' }, ...(a.user_id === meta.user.id ? [{ key: 'edit', label: 'Edit' }] : []), { key: 'delete', label: 'Delete', danger: true }], onClick: ({ key }) => (key === 'edit' ? setEditingComment(a.id) : key === 'resolve' ? void resolveNote(a.id, !a.resolved_at).then(() => activity.refetch(), (e: unknown) => message.error(e instanceof Error ? e.message : 'Could not save.')) : void deleteComment(a.id)) }}>
                              <Button size="small" type="text" icon={<Icon name="more" />} aria-label="Comment actions" />
                            </Dropdown>
                          )}
                        </div>
                        {editingComment === a.id
                          ? <NoteEditor object="task" id={t.id} word="Comment" okText="Save comment" start={a.meta?.rich ?? textToHtml((a.body ?? a.subject ?? '').replace(tokens, '@$1'))} onSave={(note) => saveComment(a.id, note)} onCancel={() => setEditingComment(null)} />
                          : <Words of={{ ...a, body: a.body ?? a.subject }} />}
                        <Files of={a} />
                        <Talk entry={a} object="task" recordId={t.id} noun="comment" canAdd post={(note) => api(`/api/tasks/${t.id}/comments`, { json: note })} onChanged={() => void activity.refetch()} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) },
            ...(can('document.view') ? [{ key: 'files', label: 'Files', children: <RecordFiles object="task" id={t.id} label={t.subject} /> }] : []),
            { key: 'history', label: 'History', children: (
              <div className="tk-history">
                {(history.data?.entries ?? []).length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No changes yet" /> : history.data!.entries.map((h) => (
                  <div key={h.id} className="tk-history-row"><Typography.Text type="secondary">{when(h.at)}</Typography.Text><div><strong>{h.user_name ?? 'System'}</strong> {h.summary ?? (h.action === 'create' ? 'created the task' : h.action === 'delete' ? 'deleted the task' : h.action === 'restore' ? 'restored the task' : 'changed the task')}{h.reason ? ` (${h.reason})` : ''}{h.action !== 'create' && h.lines.length > 0 && <Changes lines={h.lines} />}</div></div>
                ))}
              </div>
            ) },
          ]} />
          {done && Boolean(proof.data?.records.length) && <p className="ss-gap-top">Evidence: {proof.data!.records.map((n, i) => <Fragment key={String(n.id)}>{i > 0 && ', '}<Link to={`/notes/${String(n.id)}`}>{String(n._name ?? 'Note')}</Link></Fragment>)}</p>}
          <Typography.Paragraph type="secondary" className="tk-note ss-gap-top">
            Created {t.created_at ? when(t.created_at) : ''}{createdBy ? ` by ${createdBy}` : t.source ? ` by ${sourceLabel(t.source)?.toLowerCase()}` : ''}{done && t.completed_at ? ` · completed ${when(t.completed_at)}${t.completed_by ? ` by ${personName(t.completed_by)}` : ''}` : ''}
          </Typography.Paragraph>
        </div>
      )}
      {stepOpen && step.data?.stepId && (
        <StepDrawer stepId={step.data.stepId} onClose={() => { setStepOpen(false); void task.refetch().then((r) => { if (inRun && r.data?.status === 'done') next(true); }); void client.invalidateQueries({ queryKey: ['records', 'task'] }); onChanged(); }} actions={stepActions} canEdit={step.data.subject ? can(`${step.data.subject.object}.edit`) : false} recordLink={step.data.subject ? { to: recordPath(step.data.subject.object, step.data.subject.id), label: 'Open case' } : undefined} />
      )}
      {covering && t && <TaskCover taskId={String(t.id)} onClose={() => setCovering(false)} />}
      {copying && t && <CopyTask task={t} onClose={() => setCopying(false)} onCopied={(ids) => { setCopying(false); onChanged(); if (ids.length === 1) onOpenTask(ids[0]!); }} />}
      {/* The step's Complete, Skip and Hand over dialogs. */}
      {stepActions.element}
      <Modal open={cancelOpen} title="Cancel task?" okText="Cancel task" okButtonProps={{ danger: true, disabled: cancelReason.trim().length < 3 }} cancelText="Keep"
        onOk={() => { void save({ status: 'cancelled', status_detail: null, cancel_reason: cancelReason.trim() }, 'Canceled'); setCancelOpen(false); }} onCancel={() => setCancelOpen(false)} destroyOnHidden>
        <Input.TextArea autoFocus value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={250} placeholder="Reason" aria-label="Cancellation reason" />
      </Modal>
    </Drawer>
  );
}

/** The way into the work for a task about a member: the number to call, the case, and a note (Epic In Basket's patient actions). */
function MemberWork({ task }: { task: TaskRow }) {
  const { can } = useMeta(); const label = usePickLabel();
  const member = useRecord('member', task.member_id!).data;
  if (!member) return null;
  const phone = member.phone ? String(member.phone) : null; const notes = phoneNotes(member, 'phone');
  const about = new URLSearchParams({ task: task.id, member: task.member_id!, ...(task.episode_id ? { episode: task.episode_id } : {}) });
  // Known before the call starts, so that an interpreter is on the line (NFR-194).
  const spoken = String(member.spoken_language ?? member.written_language ?? ''); const speaks = [spoken && spoken !== 'english' ? `Speaks ${label('language', spoken)}` : '', member.interpreter_needed ? 'interpreter needed' : ''].filter(Boolean).join(', ');
  return (
    <div className="tk-work">
      {phone ? <span className={notes.length ? 'tk-work-alert' : undefined}><a href={`tel:${phone}`}>{formatPhone(phone)}</a> {notes.join(', ')}</span> : <span>No phone</span>}
      {speaks && <span className={member.interpreter_needed ? 'tk-work-alert' : undefined}>{speaks.charAt(0).toUpperCase() + speaks.slice(1)}</span>}
      <Link to={`/o/member/${task.member_id}`}>Open member</Link>
      {can('note.create') && !['done', 'cancelled'].includes(task.status) && <Link to={`/notes/new?${about}`}><Button size="small" icon={<Icon name="note" />}>Write note</Button></Link>}
    </div>
  );
}

/** A search-as-you-type picker for one related record, using the record type's lookup. */
function LookupSelect({ object, value, label, placeholder, disabled, onChange, ariaLabel, filter, link, onOpen }: {
  object: string; value: string | null; label?: string | null; placeholder: string; disabled?: boolean; onChange: (id: string | null) => void; ariaLabel: string;
  filter?: { field: string; value: string }; link?: boolean; onOpen?: (id: string) => void;
}) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery({ queryKey: ['lookup', object, term, filter?.value], queryFn: () => findRecords(object, { q: term, filters: filter ? [{ field: filter.field, op: 'eq', value: filter.value }] : undefined }), enabled: term.length >= 1 || Boolean(filter), staleTime: 30_000 });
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
  const [draft, setDraft] = useState<RepeatRule>(() => parseRepeat(value) ?? { freq: 'WEEKLY', interval: 1, byDay: [], byMonthDay: null, from: 'DUE', until: null, workdays: false });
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
      <Checkbox checked={draft.workdays} onChange={(e) => setDraft({ ...draft, workdays: e.target.checked })}>Move weekends and holidays to the next business day</Checkbox>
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
