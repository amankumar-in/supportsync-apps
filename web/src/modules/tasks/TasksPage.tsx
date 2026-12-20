// Tasks: one list of everything assigned to me or my team, whatever created it (a person, a workflow step,
// an automation rule, the calendar, eligibility, a co-signature). Saved views, grouping by due date, a board
// by status, quick add with typed dates, times, people, labels and repeats, inline changes, bulk actions with
// undo, a supervisor workload view and recently deleted tasks. Completing a workflow task moves its workflow on.
import { AppstoreOutlined, CalendarOutlined, CheckOutlined, DeleteOutlined, MoreOutlined, PlusOutlined, ReloadOutlined, RetweetOutlined, UndoOutlined, UnorderedListOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Avatar, Badge, Button, Checkbox, DatePicker, Dropdown, Empty, Input, Segmented, Select, Skeleton, Space, Table, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { parseQuickAdd } from './quickAdd';
import { TaskDrawer } from './TaskDrawer';
import { addDaysIso, compareTasks, describeRepeat, dueGroup, DUE_GROUPS, sourceLabel, todayIso, type TaskRow } from './taskUtils';
import '../../styles/tasks.css';

type ViewKey = 'mine' | 'team' | 'overdue' | 'today' | 'upcoming' | 'unassigned' | 'created' | 'following' | 'done' | 'all' | 'workload' | 'person' | 'deleted';
const OPEN = ['open', 'in_progress', 'waiting'];

export function TasksPage() {
  const { meta, option, picklist, can, personName } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as ViewKey | null) ?? 'mine';
  const layout = params.get('layout') === 'board' ? 'board' : 'list';
  const openId = params.get('task');
  const personId = params.get('person');
  const [q, setQ] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [priority, setPriority] = useState<string | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [quick, setQuick] = useState('');
  const [adding, setAdding] = useState(false);
  const me = meta.user.id;
  const supervisor = can('task.edit') && (meta.role.record_access !== 'own' || can('setup.customize'));
  const myTeam = meta.people.find((p) => p.id === me)?.team_id ?? null;
  const teamIds = useMemo(() => (myTeam ? meta.people.filter((p) => p.team_id === myTeam && p.status === 'active').map((p) => p.id) : [me]), [myTeam, meta.people, me]);
  const today = todayIso(meta.agency.timezone);
  const activePeople = meta.people.filter((p) => p.status === 'active');
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) { if (v === null) n.delete(k); else n.set(k, v); } setParams(n, { replace: true }); };

  // Two groups, like Asana's My tasks and Todoist's Today/Upcoming: my own work first, other people's work after.
  // Each view says in one line what it holds, so no list is mistaken for "mine".
  const VIEW_GROUPS: Array<{ title: string; views: Array<{ key: ViewKey; label: string; about: string }> }> = [
    { title: 'My work', views: [
      { key: 'mine', label: 'My tasks', about: 'Open tasks assigned to you, including workflow steps and tasks you took from a queue.' },
      { key: 'today', label: 'Today', about: 'Your open tasks due today.' },
      { key: 'overdue', label: 'Overdue', about: 'Your open tasks past their due date.' },
      { key: 'upcoming', label: 'Upcoming', about: 'Your open tasks due in the next 7 days.' },
      { key: 'done', label: 'Completed', about: 'Tasks you completed, newest first.' },
    ] },
    { title: 'Other people’s work', views: [
      { key: 'unassigned', label: 'Unassigned', about: 'Open tasks with nobody assigned yet. Take one to make it yours.' },
      { key: 'created', label: 'I assigned to others', about: 'Open tasks you created for someone else.' },
      { key: 'following', label: 'Following', about: 'Open tasks you follow; you are told when they change.' },
      ...(myTeam ? [{ key: 'team' as const, label: 'My team', about: 'Open tasks assigned to anyone on your team.' }] : []),
      ...(supervisor ? [{ key: 'all' as const, label: 'All tasks', about: 'Every task you have access to, whoever it is assigned to.' }, { key: 'workload' as const, label: 'Team workload', about: 'Open, overdue and due-today counts for each person. Pick a person to see their tasks.' }] : []),
    ] },
  ];
  const VIEWS = [...VIEW_GROUPS.flatMap((g) => g.views), { key: 'deleted' as const, label: 'Recently deleted', about: 'Tasks deleted in the last 30 days. Restore one to bring it back.' }];

  // Who and when. Status is added for the list (open, or completed); the board shows every status.
  const scope = useMemo<Filter[]>(() => {
    const f: Filter[] = [];
    if (['mine', 'overdue', 'today', 'upcoming'].includes(view)) f.push({ field: 'assignee_id', op: 'eq', value: me });
    if (view === 'person' && personId) f.push({ field: 'assignee_id', op: 'eq', value: personId });
    if (view === 'team') f.push({ field: 'assignee_id', op: 'in', value: teamIds });
    if (view === 'unassigned') f.push({ field: 'assignee_id', op: 'is_empty' });
    if (view === 'created') f.push({ field: 'created_by', op: 'eq', value: me }, { field: 'assignee_id', op: 'ne', value: me });
    if (view === 'done') f.push({ field: 'assignee_id', op: 'eq', value: me });
    if (view === 'overdue') f.push({ field: 'due_date', op: 'lt', value: today });
    if (view === 'today') f.push({ field: 'due_date', op: 'eq', value: today });
    if (view === 'upcoming') f.push({ field: 'due_date', op: 'between', value: [today, addDaysIso(today, 7)] });
    if (type) f.push({ field: 'type', op: 'eq', value: type });
    if (priority) f.push({ field: 'priority', op: 'eq', value: priority });
    if (memberId) f.push({ field: 'member_id', op: 'eq', value: memberId });
    return f;
  }, [view, me, personId, teamIds, today, type, priority, memberId]);
  const listing = !['workload', 'deleted'].includes(view);
  const about = view === 'person' && personId !== null ? `Open tasks assigned to ${personName(personId)}.` : VIEWS.find((v) => v.key === view)?.about ?? '';
  const query = useQuery({
    queryKey: ['records', 'task', 'tasks-page', view, scope, layout],
    queryFn: () => listRecords('task', { filters: [...scope, ...(view === 'done' ? [{ field: 'status', op: 'eq' as const, value: 'done' }] : view === 'all' && layout === 'list' ? [] : [{ field: 'status', op: 'in' as const, value: OPEN }])], sort: view === 'done' ? [{ field: 'completed_at', dir: 'desc' }] : [{ field: 'due_date', dir: 'asc' }], pageSize: 500 }),
    enabled: listing, refetchInterval: 60_000,
  });
  // The board also shows what was completed or cancelled in the last 14 days, so Done is never an empty column.
  const recentClosed = useQuery({
    queryKey: ['records', 'task', 'tasks-closed', view, scope],
    queryFn: () => listRecords('task', { filters: [...scope, { field: 'status', op: 'in', value: ['done', 'cancelled'] }, { field: 'updated_at', op: 'gte', value: addDaysIso(today, -14) }], sort: [{ field: 'updated_at', dir: 'desc' }], pageSize: 100 }),
    enabled: listing && layout === 'board' && view !== 'done',
  });
  const following = view === 'following';
  const counts = useQuery({
    queryKey: ['records', 'task', 'tasks-counts', me, today],
    queryFn: async () => {
      const base: Filter[] = [{ field: 'status', op: 'in', value: OPEN }, { field: 'assignee_id', op: 'eq', value: me }];
      const [mine, overdue, dueToday, unassigned, others] = await Promise.all([
        listRecords('task', { filters: base, pageSize: 1 }), listRecords('task', { filters: [...base, { field: 'due_date', op: 'lt', value: today }], pageSize: 1 }),
        listRecords('task', { filters: [...base, { field: 'due_date', op: 'eq', value: today }], pageSize: 1 }), listRecords('task', { filters: [{ field: 'status', op: 'in', value: OPEN }, { field: 'assignee_id', op: 'is_empty' }], pageSize: 1 }),
        listRecords('task', { filters: [{ field: 'status', op: 'in', value: OPEN }, { field: 'assignee_id', op: 'ne', value: me }, { field: 'assignee_id', op: 'is_not_empty' }], pageSize: 1 }),
      ]);
      return { mine: mine.total, overdue: overdue.total, today: dueToday.total, unassigned: unassigned.total, others: others.total };
    },
    staleTime: 30_000,
  });
  const term = q.trim().toLowerCase();
  const rows = useMemo(() => {
    const all = [...((query.data?.records ?? []) as unknown as TaskRow[]), ...((recentClosed.data?.records ?? []) as unknown as TaskRow[])];
    const unique = [...new Map(all.map((r) => [r.id, r])).values()];
    // Search covers the title, description, member, episode and labels.
    return unique.filter((r) => (!following || (r.watcher_ids ?? []).includes(me)) && (!term || [r.subject, r.description, (r._labels as Record<string, string | null> | undefined)?.member_id, (r._labels as Record<string, string | null> | undefined)?.episode_id, ...(r.labels ?? [])].some((v) => v && String(v).toLowerCase().includes(term))))
      .sort(view === 'done' ? (a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '') : compareTasks);
  }, [query.data, recentClosed.data, term, view, following, me]);
  const refresh = useCallback(() => { void client.invalidateQueries({ queryKey: ['records', 'task'] }); }, [client]);

  const restore = async (ids: string[]) => {
    const results = await Promise.allSettled(ids.map((id) => api(`/api/tasks/${id}/restore`, { json: {} })));
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) void message.error(`${failed} could not be restored.`); else void message.success(ids.length === 1 ? 'Task restored' : `${ids.length} tasks restored`);
    refresh(); void client.invalidateQueries({ queryKey: ['tasks', 'deleted'] });
  };
  /** A success message with an Undo button. */
  const undoable = (text: string, undo: () => void) => {
    const key = `undo-${Date.now()}`;
    void message.success({ key, duration: 8, content: <span>{text} <Button size="small" type="link" icon={<UndoOutlined />} onClick={() => { message.destroy(key); undo(); }}>Undo</Button></span> });
  };
  const patch = async (task: TaskRow, values: Record<string, unknown>, done?: string) => {
    try { await api(`/api/o/task/${task.id}`, { method: 'PATCH', json: values }); if (done) void message.success(done); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const complete = async (task: TaskRow) => {
    if (task.source === 'workflow') { set({ task: task.id }); return; } // the step may need an outcome or evidence: the drawer shows it
    const reopening = task.status === 'done';
    try {
      await api(`/api/o/task/${task.id}`, { method: 'PATCH', json: { status: reopening ? 'open' : 'done' } });
      refresh();
      if (reopening) void message.success('Reopened');
      else undoable(task.recurrence ? `Completed. It repeats (${describeRepeat(task.recurrence).toLowerCase()}), so the next one was added.` : 'Completed', () => void patch(task, { status: task.status }, 'Reopened'));
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const parsed = useMemo(() => parseQuickAdd(quick, today, activePeople.map((p) => ({ id: p.id, name: p.name }))), [quick, today, activePeople]);
  const quickAdd = async () => {
    if (!parsed.subject) return;
    setAdding(true);
    try {
      const assignee = parsed.assigneeId ?? (view === 'unassigned' ? null : view === 'person' && personId ? personId : me);
      await api('/api/o/task', { json: { subject: parsed.subject, due_date: parsed.due ?? (view === 'today' ? today : null), due_time: parsed.time, priority: parsed.priority ?? 'normal', assignee_id: assignee, labels: parsed.labels.length ? parsed.labels : undefined, recurrence: parsed.recurrence, status: 'open', type: 'to_do', member_id: memberId ?? undefined } });
      setQuick(''); refresh();
      void message.success(parsed.due ? `Added, due ${dayjs(parsed.due).format('ddd, MMM D')}${assignee && assignee !== me ? ` for ${personName(assignee)}` : ''}` : 'Added');
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); } finally { setAdding(false); }
  };
  const selectedRows = rows.filter((r) => selected.includes(r.id));
  const anyWorkflow = selectedRows.some((r) => r.source === 'workflow');
  const bulk = async (values: Record<string, unknown> | 'delete', label: string) => {
    const targets = selectedRows;
    const results = await Promise.allSettled(targets.map((t) => (values === 'delete' ? api(`/api/o/task/${t.id}`, { method: 'DELETE' }) : api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }))));
    const ok = targets.filter((_, i) => results[i]!.status === 'fulfilled');
    const failed = targets.length - ok.length;
    setSelected([]); refresh();
    if (failed) void message.warning(`${ok.length} changed, ${failed} could not be changed.`);
    else if (values === 'delete') undoable(`Deleted ${ok.length} ${ok.length === 1 ? 'task' : 'tasks'}`, () => void restore(ok.map((t) => t.id)));
    else if (values.status === 'done') undoable(`${label}: ${ok.length}`, () => void Promise.all(ok.map((t) => api(`/api/o/task/${t.id}`, { method: 'PATCH', json: { status: t.status } }))).then(refresh));
    else void message.success(`${label}: ${ok.length}`);
  };
  const confirmDelete = () => modal.confirm({ title: `Delete ${selectedRows.length} ${selectedRows.length === 1 ? 'task' : 'tasks'}?`, content: 'You can restore them from Recently deleted for 30 days.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => bulk('delete', 'Deleted') });

  const people = activePeople.map((p) => ({ value: p.id, label: p.title ? `${p.name} · ${p.title}` : p.name }));
  const typeOptions = (picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const priorityOptions = (picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const statusOptions = (picklist('task_status')?.options ?? []);
  const groups = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const r of rows) { const g = view === 'done' ? 'done' : r.status === 'done' || r.status === 'cancelled' ? 'closed' : dueGroup(r.due_date, today); map.set(g, [...(map.get(g) ?? []), r]); }
    return map;
  }, [rows, today, view]);

  const row = (t: TaskRow) => {
    const done = t.status === 'done';
    const overdue = !done && t.due_date && t.due_date < today;
    const labels = (t._labels ?? {}) as Record<string, string | null>;
    const from = sourceLabel(t.source);
    return (
      <div key={t.id} className={`tk-row${done ? ' is-done' : ''}${selected.includes(t.id) ? ' is-selected' : ''}${openId === t.id ? ' is-open' : ''}`}>
        <Checkbox className="tk-select" checked={selected.includes(t.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, t.id] : selected.filter((x) => x !== t.id))} aria-label={`Select ${t.subject}`} />
        <Tooltip title={t.source === 'workflow' ? 'Complete the workflow step' : done ? 'Reopen' : 'Mark complete'}>
          <button type="button" className={`tk-check${done ? ' is-on' : ''}`} aria-label={done ? `Reopen ${t.subject}` : `Complete ${t.subject}`} aria-pressed={done} onClick={() => void complete(t)}>{done && <CheckOutlined />}</button>
        </Tooltip>
        <button type="button" className="tk-main" onClick={() => set({ task: t.id })}>
          <span className="tk-subject" title={t.subject}>{t.subject}</span>
          <span className="tk-meta">
            {from && <Tag className="tk-tag">{from}</Tag>}
            {t.recurrence && <Tooltip title={describeRepeat(t.recurrence)}><RetweetOutlined aria-label={describeRepeat(t.recurrence)} /></Tooltip>}
            {t.type && t.type !== 'to_do' && <span>{option('task_type', t.type)?.label ?? t.type}</span>}
            {t.member_id && <span>{labels.member_id ?? 'Member'}</span>}
            {t.episode_id && !t.member_id && <span>{labels.episode_id ?? 'Episode'}</span>}
            {t.due_time && <span>{dayjs(`2000-01-01T${t.due_time}`).format('h:mm A')}</span>}
            {(t.checklist as Array<{ done?: boolean }> | null)?.length ? <span>{(t.checklist as Array<{ done?: boolean }>).filter((c) => c.done).length}/{(t.checklist as unknown[]).length} checked</span> : null}
            {(t.labels ?? []).map((l) => <span key={l} className="tk-label">#{l}</span>)}
          </span>
        </button>
        <span className="tk-priority-cell">{t.priority && t.priority !== 'normal' && <Tag color={option('priority', t.priority)?.color} className="tk-priority">{option('priority', t.priority)?.label}</Tag>}</span>
        <DatePicker
          size="small" variant="borderless" className={`tk-due${overdue ? ' is-overdue' : ''}`} format="MMM D" placeholder="No date" allowClear
          value={t.due_date ? dayjs(t.due_date) : null} onChange={(d) => void patch(t, { due_date: d ? d.format('YYYY-MM-DD') : null })} aria-label={`Due date for ${t.subject}`}
        />
        {t.assignee_id ? (
          <Select
            size="small" variant="borderless" className={`tk-assignee${t.assignee_id === me && ['mine', 'today', 'overdue', 'upcoming', 'done'].includes(view) ? ' is-me' : ''}`} value={t.assignee_id} allowClear showSearch={{ optionFilterProp: 'label' }} labelRender={() => <span className="tk-assignee-label"><Avatar size={20} className="ss-avatar">{initials(personName(t.assignee_id))}</Avatar><span className="tk-assignee-name">{personName(t.assignee_id)}</span></span>}
            options={people} onChange={(v) => void patch(t, { assignee_id: v ?? null }, v ? `Assigned to ${personName(v)}` : 'Unassigned')} aria-label={`Assigned to, for ${t.subject}`} popupMatchSelectWidth={240}
          />
        ) : <Button size="small" type="link" className="tk-claim" onClick={() => void patch(t, { assignee_id: me }, 'Assigned to you')}>Assign to me</Button>}
      </div>
    );
  };

  const board = () => (
    <div className="tk-board">
      {statusOptions.map((col) => {
        const list = rows.filter((r) => r.status === col.value);
        const move = (t: TaskRow) => { if (t.status === col.value) return; if (t.source === 'workflow' && ['done', 'cancelled'].includes(col.value)) set({ task: t.id }); else void patch(t, { status: col.value }, `Moved to ${col.label}`); };
        return (
          <section key={col.value} className="tk-col" aria-label={col.label} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const t = rows.find((r) => r.id === e.dataTransfer.getData('text/task')); if (t) move(t); }}>
            <div className="tk-col-head"><Badge color={col.color && col.color !== 'default' ? col.color : undefined} text={col.label} /><span className="tk-col-count">{list.length}{['done', 'cancelled'].includes(col.value) && view !== 'done' ? ' · last 14 days' : ''}</span></div>
            {list.map((t) => (
              <div key={t.id} className="tk-card" draggable onDragStart={(e) => e.dataTransfer.setData('text/task', t.id)} onClick={() => set({ task: t.id })} role="button" tabIndex={0} aria-label={t.subject} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set({ task: t.id }); } }}>
                <div className="tk-card-top">
                  <div className="tk-card-title">{t.subject}</div>
                  {/* Moving without dragging: for keyboards and touch screens. */}
                  <Dropdown trigger={['click']} menu={{ items: statusOptions.filter((o) => o.value !== t.status).map((o) => ({ key: o.value, label: `Move to ${o.label}` })), onClick: ({ key, domEvent }) => { domEvent.stopPropagation(); const target = statusOptions.find((o) => o.value === key); if (target) { if (t.source === 'workflow' && ['done', 'cancelled'].includes(key)) set({ task: t.id }); else void patch(t, { status: key }, `Moved to ${target.label}`); } } }}>
                    <Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Move ${t.subject}`} onClick={(e) => e.stopPropagation()} />
                  </Dropdown>
                </div>
                <div className="tk-meta">
                  {t.due_date && <span className={t.due_date < today && t.status !== 'done' ? 'tk-overdue' : undefined}><CalendarOutlined /> {dayjs(t.due_date).format('MMM D')}</span>}
                  {t.assignee_id && <span className="tk-assignee-label"><Avatar size={18} className="ss-avatar">{initials(personName(t.assignee_id))}</Avatar>{personName(t.assignee_id)}</span>}
                  {sourceLabel(t.source) && <Tag className="tk-tag">{sourceLabel(t.source)}</Tag>}
                </div>
              </div>
            ))}
            {list.length === 0 && <Typography.Text type="secondary" className="tk-empty-col">Nothing here</Typography.Text>}
          </section>
        );
      })}
    </div>
  );

  return (
    <div className="ss-page tk-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Tasks</Typography.Title>
          <Typography.Text type="secondary">{about}</Typography.Text>
        </div>
        <Space>
          {listing && <Segmented value={layout} onChange={(v) => set({ layout: v === 'board' ? 'board' : null })} options={[{ value: 'list', icon: <UnorderedListOutlined />, label: 'List' }, { value: 'board', icon: <AppstoreOutlined />, label: 'Board' }]} aria-label="Layout" />}
          <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={refresh} loading={query.isFetching} /></Tooltip>
        </Space>
      </header>
      <div className="tk-layout">
        <nav className="tk-views" aria-label="Task views">
          {VIEW_GROUPS.map((g) => (
            <div key={g.title} className="tk-view-group" role="group" aria-label={g.title}>
              <Typography.Text type="secondary" className="tk-view-title">{g.title}</Typography.Text>
              {g.views.map((v) => (
                <button type="button" key={v.key} className={`tk-view${view === v.key ? ' is-on' : ''}`} onClick={() => { set({ view: v.key === 'mine' ? null : v.key, person: null }); setSelected([]); }} aria-current={view === v.key ? 'page' : undefined}>
                  <span>{v.label}</span>
                  {v.key === 'mine' && counts.data ? <span className="tk-count">{counts.data.mine}</span> : null}
                  {v.key === 'overdue' && counts.data?.overdue ? <span className="tk-count is-bad">{counts.data.overdue}</span> : null}
                  {v.key === 'today' && counts.data?.today ? <span className="tk-count">{counts.data.today}</span> : null}
                  {v.key === 'unassigned' && counts.data?.unassigned ? <span className="tk-count">{counts.data.unassigned}</span> : null}
                </button>
              ))}
            </div>
          ))}
          <button type="button" className={`tk-view tk-view-minor${view === 'deleted' ? ' is-on' : ''}`} onClick={() => { set({ view: 'deleted', person: null }); setSelected([]); }} aria-current={view === 'deleted' ? 'page' : undefined}><span>Recently deleted</span></button>
          {view === 'person' && personId && <span className="tk-view is-on" aria-current="page">{personName(personId)}</span>}
        </nav>
        <section className="tk-content">
          {view === 'workload' ? <Workload onPerson={(id) => set({ view: 'person', person: id })} /> : view === 'deleted' ? <Deleted onRestore={(id) => void restore([id])} /> : (
            <>
              <div className="tk-toolbar">
                <Input allowClear placeholder="Search title, member, labels" value={q} onChange={(e) => setQ(e.target.value)} className="tk-search" aria-label="Search tasks" />
                <Select allowClear placeholder="Any type" value={type} onChange={(v) => setType(v ?? null)} options={typeOptions} className="tk-filter" aria-label="Type" />
                <Select allowClear placeholder="Any priority" value={priority} onChange={(v) => setPriority(v ?? null)} options={priorityOptions} className="tk-filter" aria-label="Priority" />
                <MemberFilter value={memberId} onChange={setMemberId} />
              </div>
              {can('task.create') && view !== 'done' && (
                <div className="tk-quick-wrap">
                  <div className="tk-quick">
                    <PlusOutlined aria-hidden />
                    <Input variant="borderless" placeholder='Add a task: "Call Maria about housing tomorrow at 3pm !high @casey #housing"' value={quick} onChange={(e) => setQuick(e.target.value)} onPressEnter={() => void quickAdd()} disabled={adding} aria-label="Add a task" aria-describedby="tk-quick-help" />
                  </div>
                  <div id="tk-quick-help" className="tk-quick-chips" aria-live="polite">
                    {quick ? (
                      <>
                        {parsed.tokens.map((tk, i) => <Tag key={i} color={tk.kind === 'due' || tk.kind === 'time' ? 'blue' : tk.kind === 'priority' ? 'orange' : tk.kind === 'assignee' ? 'green' : tk.kind === 'repeat' ? 'purple' : undefined}>{tk.label}</Tag>)}
                        {parsed.warnings.map((w) => <Typography.Text key={w} type="warning">{w}</Typography.Text>)}
                        <Typography.Text type="secondary">Enter to add{parsed.tokens.length ? '. Put words in "quotes" to keep them as typed.' : ''}</Typography.Text>
                      </>
                    ) : <Typography.Text type="secondary" className="tk-quick-hint">Understands dates (tomorrow, fri, Dec 28, in 2 weeks), times (at 3pm), !high or p1, @person, #label and repeats (every monday).</Typography.Text>}
                  </div>
                </div>
              )}
              {selected.length > 0 && (
                <div className="tk-bulk" role="toolbar" aria-label="Selected tasks">
                  <Typography.Text strong>{selected.length} selected</Typography.Text>
                  <Button size="small" icon={<CheckOutlined />} onClick={() => void bulk({ status: 'done' }, 'Completed')} disabled={anyWorkflow}>Complete</Button>
                  <Dropdown trigger={['click']} menu={{ items: people.map((p) => ({ key: p.value, label: p.label })), onClick: ({ key }) => void bulk({ assignee_id: key }, `Assigned to ${personName(key)}`) }}><Button size="small" icon={<UserSwitchOutlined />}>Assign to</Button></Dropdown>
                  <Dropdown trigger={['click']} menu={{ items: [{ key: '0', label: 'Today' }, { key: '1', label: 'Tomorrow' }, { key: '7', label: 'In a week' }, { key: 'none', label: 'No date' }], onClick: ({ key }) => void bulk({ due_date: key === 'none' ? null : addDaysIso(today, Number(key)) }, 'Due date changed') }}><Button size="small" icon={<CalendarOutlined />}>Due</Button></Dropdown>
                  <Dropdown trigger={['click']} menu={{ items: priorityOptions.map((p) => ({ key: p.value, label: p.label })), onClick: ({ key }) => void bulk({ priority: key }, 'Priority changed') }}><Button size="small">Priority</Button></Dropdown>
                  {can('task.delete') && <Button size="small" danger icon={<DeleteOutlined />} onClick={confirmDelete} disabled={anyWorkflow}>Delete</Button>}
                  <Button size="small" type="text" onClick={() => setSelected([])}>Clear</Button>
                  {anyWorkflow && <Typography.Text type="secondary" className="tk-note">Workflow tasks are completed or removed from their step.</Typography.Text>}
                </div>
              )}
              {query.error ? <Alert type="error" showIcon title={query.error instanceof Error ? query.error.message : 'Tasks did not load.'} action={<Button size="small" onClick={() => void query.refetch()}>Try again</Button>} /> : query.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : rows.length === 0 && layout === 'list' ? (
                <Empty description={term ? 'No tasks match the search.' : view === 'overdue' ? 'Nothing overdue.' : view === 'done' ? 'Nothing completed yet.' : view === 'mine' ? 'Nothing is assigned to you right now.' : 'No tasks here.'}>
                  {!term && view === 'mine' && (counts.data?.others || counts.data?.unassigned) ? (
                    <Space direction="vertical" size={4}>
                      {counts.data.unassigned ? <Button type="link" onClick={() => set({ view: 'unassigned' })}>{counts.data.unassigned} unassigned {counts.data.unassigned === 1 ? 'task is' : 'tasks are'} waiting for someone to take</Button> : null}
                      {counts.data.others && supervisor ? <Button type="link" onClick={() => set({ view: 'all' })}>{counts.data.others} open {counts.data.others === 1 ? 'task is' : 'tasks are'} assigned to other people</Button> : null}
                    </Space>
                  ) : null}
                </Empty>
              ) : layout === 'board' ? board() : (
                <div className="tk-list">
                  <div className="tk-list-head"><Checkbox checked={rows.length > 0 && selected.length === rows.length} indeterminate={selected.length > 0 && selected.length < rows.length} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} aria-label="Select all" /><span className="tk-list-count">{rows.length} {rows.length === 1 ? 'task' : 'tasks'}{(query.data?.total ?? 0) > 500 ? ` (first 500 of ${query.data!.total})` : ''}</span></div>
                  {(view === 'done' ? [{ key: 'done', label: 'Completed' }] : [...DUE_GROUPS, { key: 'closed', label: 'Completed or cancelled' }]).map((g) => {
                    const list = groups.get(g.key);
                    if (!list?.length) return null;
                    return (
                      <section key={g.key} className="tk-group" aria-label={g.label}>
                        <Typography.Text className={`tk-group-title${g.key === 'overdue' ? ' is-bad' : ''}`}>{g.label} <span className="tk-group-count">{list.length}</span></Typography.Text>
                        {list.map(row)}
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>
      <TaskDrawer taskId={openId} onClose={() => set({ task: null })} onChanged={refresh} onOpenTask={(id) => set({ task: id })}
        onDeleted={(t) => undoable('Task deleted', () => void restore([t.id]))} />
    </div>
  );
}

/** Supervisor view: open, overdue and due-today counts per person; a row opens that person's tasks. */
function Workload({ onPerson }: { onPerson: (id: string) => void }) {
  const { personName } = useMeta();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['tasks', 'workload'], queryFn: () => api<{ today: string; people: Array<{ user_id: string; open: number; overdue: number; due_today: number; no_date: number; urgent: number; done_7d: number }> }>('/api/tasks/workload') });
  if (isPending) return <Skeleton active />;
  if (error) return <Alert type="error" showIcon title="Workload could not be loaded." action={<Button size="small" onClick={() => void refetch()}>Try again</Button>} />;
  const rows = [...data!.people].sort((a, b) => b.overdue - a.overdue || b.open - a.open);
  return (
    <div className="ss-list ss-list-embedded">
      <Table rowKey="user_id" size="small" dataSource={rows} pagination={false} onRow={(r) => ({ onClick: () => onPerson(r.user_id), className: 'tk-clickable' })}
        columns={[
          { title: 'Person', key: 'p', render: (_, r) => <span className="tk-assignee-label"><Avatar size={24} className="ss-avatar">{initials(personName(r.user_id))}</Avatar>{personName(r.user_id)}</span>, onCell: () => ({ className: 'ss-cell-primary' }) },
          { title: 'Open', dataIndex: 'open', sorter: (a, b) => a.open - b.open, onCell: () => ({ 'data-label': 'Open' }) as never },
          { title: 'Overdue', dataIndex: 'overdue', sorter: (a, b) => a.overdue - b.overdue, render: (v: number) => (v ? <Tag color="red">{v}</Tag> : 0), onCell: () => ({ 'data-label': 'Overdue' }) as never },
          { title: 'Due today', dataIndex: 'due_today', onCell: () => ({ 'data-label': 'Due today' }) as never },
          { title: 'No due date', dataIndex: 'no_date', onCell: () => ({ 'data-label': 'No due date' }) as never },
          { title: 'Urgent or high', dataIndex: 'urgent', onCell: () => ({ 'data-label': 'Urgent or high' }) as never },
          { title: 'Completed, 7 days', dataIndex: 'done_7d', onCell: () => ({ 'data-label': 'Completed, 7 days' }) as never },
        ]} />
    </div>
  );
}

/** Tasks deleted in the last 30 days that the person may restore. */
function Deleted({ onRestore }: { onRestore: (id: string) => void }) {
  const { personName, meta } = useMeta();
  const { data, isPending } = useQuery({ queryKey: ['tasks', 'deleted'], queryFn: () => api<{ tasks: Array<{ id: string; subject: string; deleted_at: string; deleted_by: string | null }> }>('/api/tasks/deleted') });
  if (isPending) return <Skeleton active />;
  if (!data?.tasks.length) return <Empty description="No tasks deleted in the last 30 days." />;
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  return (
    <div className="tk-list">
      {data.tasks.map((t) => (
        <div key={t.id} className="tk-deleted-row"><span className="tk-subject">{t.subject}</span><Typography.Text type="secondary">Deleted {when(t.deleted_at)}{t.deleted_by ? ` by ${personName(t.deleted_by)}` : ''}</Typography.Text><Button size="small" icon={<UndoOutlined />} onClick={() => onRestore(t.id)}>Restore</Button></div>
      ))}
    </div>
  );
}

function MemberFilter({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery({ queryKey: ['lookup', 'member', term], queryFn: () => api<{ options: Array<{ id: string; name: string; subtitle?: string | null }> }>(`/api/o/member/lookup?q=${encodeURIComponent(term)}&limit=20`), enabled: term.length >= 2 || Boolean(value), staleTime: 30_000 });
  return (
    <Select
      allowClear showSearch={{ filterOption: false, onSearch: setTerm }} placeholder="Any member" value={value ?? undefined} onChange={(v) => onChange(v ?? null)} loading={isFetching} className="tk-filter tk-member" aria-label="Member"
      options={(data?.options ?? []).map((o) => ({ value: o.id, label: o.subtitle ? `${o.name} · ${o.subtitle}` : o.name }))} notFoundContent={term.length < 2 ? 'Type a name' : 'No matches'}
    />
  );
}
