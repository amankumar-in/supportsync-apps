// Tasks: one list of everything assigned to me or my team, whoever or whatever created it (a person,
// a workflow step, an automation rule). Saved views, grouping by due date, a board by status, quick
// add with typed dates, inline changes, bulk actions and a detail drawer. Completing a task made by a
// workflow moves the workflow on; steps that need an outcome or evidence open their step first.
import { CheckOutlined, DeleteOutlined, PlusOutlined, ReloadOutlined, UserSwitchOutlined, CalendarOutlined, BranchesOutlined, AppstoreOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Checkbox, DatePicker, Dropdown, Empty, Input, Segmented, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { TaskDrawer } from './TaskDrawer';
import { addDaysIso, dueGroup, DUE_GROUPS, parseQuickAdd, todayIso, type TaskRow } from './taskUtils';
import '../../styles/tasks.css';

type ViewKey = 'mine' | 'team' | 'overdue' | 'today' | 'upcoming' | 'unassigned' | 'created' | 'done' | 'all';
const VIEWS: Array<{ key: ViewKey; label: string }> = [
  { key: 'mine', label: 'My tasks' }, { key: 'team', label: 'My team' }, { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Due today' },
  { key: 'upcoming', label: 'Next 7 days' }, { key: 'unassigned', label: 'Unassigned' }, { key: 'created', label: 'Created by me' }, { key: 'done', label: 'Completed' }, { key: 'all', label: 'Everything I can see' },
];
const OPEN = ['open', 'in_progress', 'waiting'];

export function TasksPage() {
  const { meta, option, picklist, can, personName } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as ViewKey | null) ?? 'mine';
  const layout = params.get('layout') === 'board' ? 'board' : 'list';
  const openId = params.get('task');
  const [q, setQ] = useState('');
  const [source, setSource] = useState<'any' | 'manual' | 'workflow'>('any');
  const [type, setType] = useState<string | null>(null);
  const [priority, setPriority] = useState<string | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [quick, setQuick] = useState('');
  const [adding, setAdding] = useState(false);
  const me = meta.user.id;
  const myTeam = meta.people.find((p) => p.id === me)?.team_id ?? null;
  const teamIds = useMemo(() => (myTeam ? meta.people.filter((p) => p.team_id === myTeam && p.status === 'active').map((p) => p.id) : [me]), [myTeam, meta.people, me]);
  const today = todayIso(meta.agency.timezone);
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) { if (v === null) n.delete(k); else n.set(k, v); } setParams(n, { replace: true }); };

  const filters = useMemo<Filter[]>(() => {
    const f: Filter[] = [];
    if (view === 'done') f.push({ field: 'status', op: 'eq', value: 'done' });
    else if (view !== 'all') f.push({ field: 'status', op: 'in', value: OPEN });
    if (view === 'mine' || view === 'overdue' || view === 'today' || view === 'upcoming') f.push({ field: 'assignee_id', op: 'eq', value: me });
    if (view === 'team') f.push({ field: 'assignee_id', op: 'in', value: teamIds });
    if (view === 'unassigned') f.push({ field: 'assignee_id', op: 'is_empty' });
    if (view === 'created') f.push({ field: 'created_by', op: 'eq', value: me });
    if (view === 'overdue') f.push({ field: 'due_date', op: 'lt', value: today });
    if (view === 'today') f.push({ field: 'due_date', op: 'eq', value: today });
    if (view === 'upcoming') f.push({ field: 'due_date', op: 'between', value: [today, addDaysIso(today, 7)] });
    if (source === 'workflow') f.push({ field: 'source', op: 'eq', value: 'workflow' });
    if (source === 'manual') f.push({ field: 'source', op: 'is_empty' });
    if (type) f.push({ field: 'type', op: 'eq', value: type });
    if (priority) f.push({ field: 'priority', op: 'eq', value: priority });
    if (memberId) f.push({ field: 'member_id', op: 'eq', value: memberId });
    return f;
  }, [view, me, teamIds, today, source, type, priority, memberId]);
  const query = useQuery({
    queryKey: ['records', 'task', 'tasks-page', view, filters, q],
    queryFn: () => listRecords('task', { q: q || undefined, filters, sort: view === 'done' ? [{ field: 'completed_at', dir: 'desc' }] : [{ field: 'due_date', dir: 'asc' }, { field: 'priority', dir: 'desc' }], pageSize: 300 }),
    refetchInterval: 60_000,
  });
  const counts = useQuery({
    queryKey: ['records', 'task', 'tasks-counts', me, today],
    queryFn: async () => {
      const base: Filter[] = [{ field: 'status', op: 'in', value: OPEN }, { field: 'assignee_id', op: 'eq', value: me }];
      const [mine, overdue, dueToday] = await Promise.all([
        listRecords('task', { filters: base, pageSize: 1 }), listRecords('task', { filters: [...base, { field: 'due_date', op: 'lt', value: today }], pageSize: 1 }), listRecords('task', { filters: [...base, { field: 'due_date', op: 'eq', value: today }], pageSize: 1 }),
      ]);
      return { mine: mine.total, overdue: overdue.total, today: dueToday.total };
    },
    staleTime: 30_000,
  });
  const rows = useMemo(() => (query.data?.records ?? []) as unknown as TaskRow[], [query.data]);
  const refresh = useCallback(() => { void client.invalidateQueries({ queryKey: ['records', 'task'] }); }, [client]);

  const patch = async (task: TaskRow, values: Record<string, unknown>, done?: string) => {
    try { await api(`/api/o/task/${task.id}`, { method: 'PATCH', json: values }); if (done) void message.success(done); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const complete = async (task: TaskRow) => {
    if (task.source === 'workflow') { set({ task: task.id }); return; } // the step may need an outcome or evidence: the drawer shows it
    await patch(task, { status: task.status === 'done' ? 'open' : 'done' }, task.status === 'done' ? 'Reopened' : 'Done');
  };
  const quickAdd = async () => {
    const parsed = parseQuickAdd(quick, today);
    if (!parsed.subject) return;
    setAdding(true);
    try {
      await api('/api/o/task', { json: { subject: parsed.subject, due_date: parsed.due ?? (view === 'today' ? today : null), priority: parsed.priority ?? 'normal', assignee_id: view === 'unassigned' ? null : me, status: 'open', type: 'to_do' } });
      setQuick(''); refresh(); void message.success(parsed.due ? `Added, due ${dayjs(parsed.due).format('ddd, MMM D')}` : 'Added');
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); } finally { setAdding(false); }
  };
  const bulk = async (values: Record<string, unknown> | 'delete', label: string) => {
    const targets = rows.filter((r) => selected.includes(r.id));
    const go = async () => {
      const results = await Promise.allSettled(targets.map((t) => (values === 'delete' ? api(`/api/o/task/${t.id}`, { method: 'DELETE' }) : api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }))));
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed) void message.warning(`${targets.length - failed} done, ${failed} could not be changed.`); else void message.success(`${label}: ${targets.length}`);
      setSelected([]); refresh();
    };
    if (values === 'delete') modal.confirm({ title: `Delete ${targets.length} ${targets.length === 1 ? 'task' : 'tasks'}?`, content: 'They go to the deleted items, where they can be restored.', okText: 'Delete', okButtonProps: { danger: true }, onOk: go });
    else await go();
  };

  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));
  const typeOptions = (picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const priorityOptions = (picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const groups = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const r of rows) { const g = view === 'done' ? 'done' : dueGroup(r.due_date, today); map.set(g, [...(map.get(g) ?? []), r]); }
    return map;
  }, [rows, today, view]);

  const row = (t: TaskRow) => {
    const done = t.status === 'done';
    const overdue = !done && t.due_date && t.due_date < today;
    const labels = (t._labels ?? {}) as Record<string, string | null>;
    return (
      <div key={t.id} className={`tk-row${done ? ' is-done' : ''}${selected.includes(t.id) ? ' is-selected' : ''}${openId === t.id ? ' is-open' : ''}`}>
        <Checkbox className="tk-select" checked={selected.includes(t.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, t.id] : selected.filter((x) => x !== t.id))} aria-label={`Select ${t.subject}`} />
        <Tooltip title={t.source === 'workflow' ? 'Open the workflow step to finish it' : done ? 'Mark not done' : 'Mark done'}>
          <button type="button" className={`tk-check${done ? ' is-on' : ''}`} aria-label={done ? `Mark ${t.subject} not done` : `Mark ${t.subject} done`} aria-pressed={done} onClick={() => void complete(t)}>{done && <CheckOutlined />}</button>
        </Tooltip>
        <button type="button" className="tk-main" onClick={() => set({ task: t.id })}>
          <span className="tk-subject">{t.subject}</span>
          <span className="tk-meta">
            {t.source === 'workflow' && <Tag icon={<BranchesOutlined />} className="tk-tag">Workflow</Tag>}
            {t.type && t.type !== 'to_do' && <span>{option('task_type', t.type)?.label ?? t.type}</span>}
            {t.member_id && <span>{labels.member_id ?? 'Member'}</span>}
            {t.episode_id && !t.member_id && <span>{labels.episode_id ?? 'Episode'}</span>}
            {(t.checklist as Array<{ done?: boolean }> | null)?.length ? <span>{(t.checklist as Array<{ done?: boolean }>).filter((c) => c.done).length}/{(t.checklist as unknown[]).length} checked</span> : null}
          </span>
        </button>
        <span className="tk-priority-cell">{t.priority && t.priority !== 'normal' && <Tag color={option('priority', t.priority)?.color} className="tk-priority">{option('priority', t.priority)?.label}</Tag>}</span>
        <DatePicker
          size="small" variant="borderless" className={`tk-due${overdue ? ' is-overdue' : ''}`} format="MMM D" placeholder="No date" allowClear
          value={t.due_date ? dayjs(t.due_date) : null} onChange={(d) => void patch(t, { due_date: d ? d.format('YYYY-MM-DD') : null })} aria-label={`Due date for ${t.subject}`}
        />
        <Select
          size="small" variant="borderless" className="tk-assignee" value={t.assignee_id ?? undefined} placeholder="Unassigned" allowClear showSearch={{ optionFilterProp: 'label' }}
          options={people} onChange={(v) => void patch(t, { assignee_id: v ?? null }, v ? `Given to ${personName(v)}` : 'Unassigned')} aria-label={`Assigned to, for ${t.subject}`} popupMatchSelectWidth={220}
        />
      </div>
    );
  };

  const board = () => (
    <div className="tk-board">
      {(picklist('task_status')?.options ?? []).filter((o) => o.value !== 'cancelled').map((col) => {
        const list = rows.filter((r) => r.status === col.value);
        return (
          <div key={col.value} className="tk-col" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData('text/task'); const t = rows.find((r) => r.id === id); if (t && t.status !== col.value) { if (t.source === 'workflow' && col.value === 'done') set({ task: t.id }); else void patch(t, { status: col.value }); } }}>
            <div className="tk-col-head"><Badge color={col.color && col.color !== 'default' ? col.color : undefined} text={col.label} /><span className="tk-col-count">{list.length}</span></div>
            {list.map((t) => (
              <div key={t.id} className="tk-card" draggable onDragStart={(e) => e.dataTransfer.setData('text/task', t.id)} onClick={() => set({ task: t.id })} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') set({ task: t.id }); }}>
                <div className="tk-card-title">{t.subject}</div>
                <div className="tk-meta">
                  {t.due_date && <span className={t.due_date < today && t.status !== 'done' ? 'tk-overdue' : undefined}><CalendarOutlined /> {dayjs(t.due_date).format('MMM D')}</span>}
                  {t.assignee_id && <span>{personName(t.assignee_id)}</span>}
                  {t.source === 'workflow' && <Tag icon={<BranchesOutlined />} className="tk-tag">Workflow</Tag>}
                </div>
              </div>
            ))}
            {list.length === 0 && <Typography.Text type="secondary" className="tk-empty-col">Nothing here</Typography.Text>}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="ss-page tk-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Tasks</Typography.Title>
          <Typography.Text type="secondary">Everything waiting on you or your team, whether a person, a workflow or a rule created it.</Typography.Text>
        </div>
        <Space>
          <Segmented value={layout} onChange={(v) => set({ layout: v === 'board' ? 'board' : null })} options={[{ value: 'list', icon: <UnorderedListOutlined />, label: 'List' }, { value: 'board', icon: <AppstoreOutlined />, label: 'Board' }]} aria-label="Layout" />
          <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={refresh} loading={query.isFetching} /></Tooltip>
        </Space>
      </header>
      <div className="tk-layout">
        <nav className="tk-views" aria-label="Task views">
          {VIEWS.map((v) => (
            <button type="button" key={v.key} className={`tk-view${view === v.key ? ' is-on' : ''}`} onClick={() => { set({ view: v.key === 'mine' ? null : v.key }); setSelected([]); }} aria-current={view === v.key ? 'page' : undefined}>
              <span>{v.label}</span>
              {v.key === 'mine' && counts.data ? <span className="tk-count">{counts.data.mine}</span> : null}
              {v.key === 'overdue' && counts.data?.overdue ? <span className="tk-count is-bad">{counts.data.overdue}</span> : null}
              {v.key === 'today' && counts.data?.today ? <span className="tk-count">{counts.data.today}</span> : null}
            </button>
          ))}
        </nav>
        <section className="tk-content">
          <div className="tk-toolbar">
            <Input.Search allowClear placeholder="Search tasks" onSearch={setQ} onChange={(e) => !e.target.value && setQ('')} className="tk-search" aria-label="Search tasks" />
            <Select value={source} onChange={setSource} className="tk-filter" aria-label="Created by" options={[{ value: 'any', label: 'Any source' }, { value: 'manual', label: 'Added by people' }, { value: 'workflow', label: 'From workflows' }]} />
            <Select allowClear placeholder="Any type" value={type} onChange={(v) => setType(v ?? null)} options={typeOptions} className="tk-filter" aria-label="Type" />
            <Select allowClear placeholder="Any priority" value={priority} onChange={(v) => setPriority(v ?? null)} options={priorityOptions} className="tk-filter" aria-label="Priority" />
            <MemberFilter value={memberId} onChange={setMemberId} />
          </div>
          {can('task.create') && view !== 'done' && (
            <div className="tk-quick">
              <PlusOutlined aria-hidden />
              <Input variant="borderless" placeholder='Add a task, for example "Call Maria about housing tomorrow !high"' value={quick} onChange={(e) => setQuick(e.target.value)} onPressEnter={() => void quickAdd()} disabled={adding} aria-label="Add a task" />
              {quick && <Typography.Text type="secondary" className="tk-quick-hint">{(() => { const p = parseQuickAdd(quick, today); return [p.due && `due ${dayjs(p.due).format('ddd, MMM D')}`, p.priority && `${p.priority} priority`].filter(Boolean).join(' · ') || 'Enter to add'; })()}</Typography.Text>}
            </div>
          )}
          {selected.length > 0 && (
            <div className="tk-bulk" role="toolbar" aria-label="Selected tasks">
              <Typography.Text strong>{selected.length} selected</Typography.Text>
              <Button size="small" icon={<CheckOutlined />} onClick={() => void bulk({ status: 'done' }, 'Marked done')} disabled={rows.some((r) => selected.includes(r.id) && r.source === 'workflow')}>Mark done</Button>
              <Dropdown trigger={['click']} menu={{ items: people.map((p) => ({ key: p.value, label: p.label })), onClick: ({ key }) => void bulk({ assignee_id: key }, `Given to ${personName(key)}`) }}><Button size="small" icon={<UserSwitchOutlined />}>Assign to</Button></Dropdown>
              <Dropdown trigger={['click']} menu={{ items: [{ key: '0', label: 'Today' }, { key: '1', label: 'Tomorrow' }, { key: '7', label: 'In a week' }, { key: 'none', label: 'No date' }], onClick: ({ key }) => void bulk({ due_date: key === 'none' ? null : addDaysIso(today, Number(key)) }, 'Due date changed') }}><Button size="small" icon={<CalendarOutlined />}>Due</Button></Dropdown>
              {can('task.delete') && <Button size="small" danger icon={<DeleteOutlined />} onClick={() => void bulk('delete', 'Deleted')}>Delete</Button>}
              <Button size="small" type="text" onClick={() => setSelected([])}>Clear</Button>
              {rows.some((r) => selected.includes(r.id) && r.source === 'workflow') && <Typography.Text type="secondary" className="tk-note">Workflow tasks are finished from their step.</Typography.Text>}
            </div>
          )}
          {query.error ? <Alert type="error" showIcon title={query.error instanceof Error ? query.error.message : 'Tasks did not load.'} action={<Button size="small" onClick={() => void query.refetch()}>Try again</Button>} /> : query.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : rows.length === 0 ? (
            <Empty description={view === 'overdue' ? 'Nothing overdue. Nicely done.' : view === 'done' ? 'Nothing completed yet.' : 'No tasks here.'} />
          ) : layout === 'board' ? board() : (
            <div className="tk-list">
              <div className="tk-list-head"><Checkbox checked={selected.length === rows.length} indeterminate={selected.length > 0 && selected.length < rows.length} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} aria-label="Select all" /><span className="tk-list-count">{query.data?.total ?? rows.length} {rows.length === 1 ? 'task' : 'tasks'}</span></div>
              {(view === 'done' ? [{ key: 'done', label: 'Completed' }] : DUE_GROUPS).map((g) => {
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
        </section>
      </div>
      <TaskDrawer taskId={openId} onClose={() => set({ task: null })} onChanged={refresh} />
    </div>
  );
}

function MemberFilter({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery({ queryKey: ['lookup', 'member', term], queryFn: () => api<{ options: Array<{ id: string; name: string; subtitle?: string | null }> }>(`/api/o/member/lookup?q=${encodeURIComponent(term)}&limit=20`), enabled: term.length >= 2 || Boolean(value), staleTime: 30_000 });
  return (
    <Select
      allowClear showSearch={{ filterOption: false, onSearch: setTerm }} placeholder="Any member" value={value ?? undefined} onChange={(v) => onChange(v ?? null)} loading={isFetching} className="tk-filter tk-member" aria-label="Member"
      options={(data?.options ?? []).map((o) => ({ value: o.id, label: o.name }))} notFoundContent={term.length < 2 ? 'Type a name' : 'No matches'}
    />
  );
}

