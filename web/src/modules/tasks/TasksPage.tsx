// Tasks (docs/requirements/tasks-rebuild-precedents.md). The left list has My tasks (Asana's My Tasks: only my own
// tasks, in sections), the team queues I belong to with their counts (Salesforce queues; counts beside names as in
// Epic In Basket folders), Unassigned for supervisors, and Workload for supervisors (Asana Workload). Recently deleted
// sits apart at the bottom (TASK-023). Completing a workflow task moves its workflow on.
import { AppstoreOutlined, CalendarOutlined, PlusOutlined, ReloadOutlined, UnorderedListOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Dropdown, Empty, Segmented, Select, Skeleton, Space, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { MyTasks, type MyLayout, type MyShow, type MySort } from './MyTasks';
import { Deleted, Workload } from './TaskExtras';
import { TaskCreate } from './TaskCreate';
import { TaskDrawer } from './TaskDrawer';
import { TaskRowView, useTaskActions } from './TaskRowView';
import { compareTasks, todayIso, type TaskRow } from './taskUtils';
import '../../styles/tasks.css';

interface Queue { id: string; name: string; description: string | null; color: string | null; open: number; member: boolean; memberCount: number }
interface Queues { queues: Queue[]; unassigned: number | null; canRoute: boolean }

export function TasksPage() {
  const { meta, can, personName } = useMeta();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? 'my';
  const queueId = params.get('queue');
  const personId = params.get('person');
  const openId = params.get('task');
  const layout = (['board', 'calendar'].includes(params.get('layout') ?? '') ? params.get('layout') : 'list') as MyLayout;
  const show = (['completed', 'all'].includes(params.get('show') ?? '') ? params.get('show') : 'incomplete') as MyShow;
  const sort = (['due', 'priority', 'alpha'].includes(params.get('sort') ?? '') ? params.get('sort') : 'manual') as MySort;
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) { if (v === null) n.delete(k); else n.set(k, v); } setParams(n, { replace: true }); };
  const open = (id: string | null) => set({ task: id });
  const [creating, setCreating] = useState(false);
  const actions = useTaskActions((id) => open(id));
  const queues = useQuery({ queryKey: ['tasks', 'queues'], queryFn: () => api<Queues>('/api/tasks/queues'), refetchInterval: 60_000 });
  const myCount = useQuery({ queryKey: ['records', 'task', 'my-count'], queryFn: () => listRecords('task', { filters: [{ field: 'assignee_id', op: 'eq', value: meta.user.id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], pageSize: 1 }) });
  const supervisor = Boolean(queues.data?.canRoute);
  const queue = queues.data?.queues.find((q) => q.id === queueId);

  const title = view === 'queue' ? (queue?.name ?? 'Queue') : view === 'unassigned' ? 'Unassigned' : view === 'workload' ? 'Workload' : view === 'person' && personId ? personName(personId) : view === 'deleted' ? 'Recently deleted' : 'My tasks';
  const about = view === 'queue' ? (queue?.description || 'Tasks waiting in this team queue. Take one to make it yours.')
    : view === 'unassigned' ? 'Tasks with no person and no queue. Take one, or send it to a person or a queue.'
      : view === 'workload' ? 'Open, overdue and due-today tasks for each person. Pick a person to see their tasks.'
        : view === 'person' ? `Open tasks assigned to ${personId ? personName(personId) : 'this person'}.`
          : view === 'deleted' ? 'Tasks deleted in the last 30 days. Restore one to bring it back.'
            : 'Only tasks assigned to you, from people, workflows and plan files. Arrange them in sections; dates move them up to Upcoming and Today.';
  const go = (patch: Record<string, string | null>) => set({ view: null, queue: null, person: null, task: null, ...patch });

  return (
    <div className="ss-page tk-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">{title}</Typography.Title>
          <Typography.Text type="secondary">{about}</Typography.Text>
        </div>
        <Space wrap>
          {view === 'my' && (
            <>
              <Segmented value={layout} onChange={(v) => set({ layout: v === 'list' ? null : String(v) })} aria-label="View"
                options={[{ value: 'list', icon: <UnorderedListOutlined />, label: 'List' }, { value: 'board', icon: <AppstoreOutlined />, label: 'Board' }, { value: 'calendar', icon: <CalendarOutlined />, label: 'Calendar' }]} />
              <Select value={show} onChange={(v) => set({ show: v === 'incomplete' ? null : v })} aria-label="Which tasks" className="tk-filter-sm"
                options={[{ value: 'incomplete', label: 'Incomplete tasks' }, { value: 'completed', label: 'Completed (30 days)' }, { value: 'all', label: 'All tasks' }]} />
              {layout !== 'calendar' && <Select value={sort} onChange={(v) => set({ sort: v === 'manual' ? null : v })} aria-label="Sort" className="tk-filter-sm"
                options={[{ value: 'manual', label: 'Sort: my order' }, { value: 'due', label: 'Sort: due date' }, { value: 'priority', label: 'Sort: priority' }, { value: 'alpha', label: 'Sort: A to Z' }]} />}
            </>
          )}
          {can('task.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New task</Button>}
          <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={actions.refresh} /></Tooltip>
        </Space>
      </header>
      <div className="tk-layout">
        <nav className="tk-views" aria-label="Task lists">
          <div className="tk-view-group">
            <button type="button" className={`tk-view${view === 'my' ? ' is-on' : ''}`} onClick={() => go({})} aria-current={view === 'my' ? 'page' : undefined}>
              <span>My tasks</span>{myCount.data ? <span className="tk-count">{myCount.data.total}</span> : null}
            </button>
          </div>
          {(queues.data?.queues.length || supervisor) ? (
            <div className="tk-view-group" role="group" aria-label="Team queues">
              <Typography.Text type="secondary" className="tk-view-title">Team queues</Typography.Text>
              {queues.data?.queues.map((q) => (
                <button key={q.id} type="button" className={`tk-view${view === 'queue' && queueId === q.id ? ' is-on' : ''}`} onClick={() => go({ view: 'queue', queue: q.id })} aria-current={view === 'queue' && queueId === q.id ? 'page' : undefined}>
                  <span>{q.name}</span>{q.open ? <span className="tk-count">{q.open}</span> : null}
                </button>
              ))}
              {supervisor && (
                <button type="button" className={`tk-view${view === 'unassigned' ? ' is-on' : ''}`} onClick={() => go({ view: 'unassigned' })} aria-current={view === 'unassigned' ? 'page' : undefined}>
                  <span>Unassigned</span>{queues.data?.unassigned ? <span className="tk-count">{queues.data.unassigned}</span> : null}
                </button>
              )}
              {!queues.data?.queues.length && supervisor && <Typography.Text type="secondary" className="tk-view-note">No team queues yet. {can('setup.customize') ? <Link to="/o/task_queue">Create one</Link> : 'An administrator can create them.'}</Typography.Text>}
            </div>
          ) : null}
          {supervisor && (
            <div className="tk-view-group">
              <button type="button" className={`tk-view${view === 'workload' || view === 'person' ? ' is-on' : ''}`} onClick={() => go({ view: 'workload' })} aria-current={view === 'workload' ? 'page' : undefined}><span>Workload</span></button>
            </div>
          )}
          <button type="button" className={`tk-view tk-view-minor${view === 'deleted' ? ' is-on' : ''}`} onClick={() => go({ view: 'deleted' })} aria-current={view === 'deleted' ? 'page' : undefined}><span>Recently deleted</span></button>
        </nav>
        <section className="tk-content">
          {view === 'my' ? <MyTasks layout={layout} show={show} sort={sort} openId={openId} onOpen={(id) => open(id)} />
            : view === 'queue' && queueId ? <QueueList filter={{ field: 'queue_id', op: 'eq', value: queueId }} label={queue?.name ?? 'this queue'} canRoute={supervisor} queues={queues.data?.queues ?? []} openId={openId} onOpen={(id) => open(id)} />
              : view === 'unassigned' ? <QueueList filter={{ field: 'queue_id', op: 'is_empty' }} label="Unassigned" canRoute={supervisor} queues={queues.data?.queues ?? []} openId={openId} onOpen={(id) => open(id)} />
                : view === 'workload' ? <Workload onPerson={(id) => set({ view: 'person', person: id })} />
                  : view === 'person' && personId ? <PersonList personId={personId} openId={openId} onOpen={(id) => open(id)} />
                    : view === 'deleted' ? <Deleted onRestore={(id) => void actions.restore([id])} />
                      : null}
        </section>
      </div>
      <TaskDrawer taskId={openId} onClose={() => open(null)} onChanged={actions.refresh} onOpenTask={(id) => open(id)}
        onDeleted={(t) => { actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />
      <TaskCreate open={creating} onClose={() => setCreating(false)} onCreated={(id) => { actions.refresh(); open(id); }} queueId={view === 'queue' ? queueId : null} />
    </div>
  );
}

/** A queue's waiting tasks (no person yet), with Take it and Take selected (Salesforce "Accept"), and routing for supervisors. */
function QueueList({ filter, label, canRoute, queues, openId, onOpen }: { filter: { field: string; op: 'eq' | 'is_empty'; value?: string }; label: string; canRoute: boolean; queues: Queue[]; openId: string | null; onOpen: (id: string) => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const actions = useTaskActions(onOpen);
  const [selected, setSelected] = useState<string[]>([]);
  const today = todayIso(meta.agency.timezone);
  const list = useQuery({
    queryKey: ['records', 'task', 'queue', filter],
    queryFn: () => listRecords('task', { filters: [filter as never, { field: 'assignee_id', op: 'is_empty' }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 500 }),
    refetchInterval: 60_000,
  });
  const take = async (ids: string[]) => {
    try {
      const r = await api<{ taken: number; skipped: Array<{ id: string; reason: string }> }>('/api/tasks/take', { json: { ids } });
      setSelected([]); actions.refresh();
      if (r.skipped.length) void message.warning(`${r.taken} taken. ${r.skipped.length} not taken: ${r.skipped[0]!.reason}`);
      else void message.success(r.taken === 1 ? 'Taken: it is in your Recently assigned' : `${r.taken} taken: they are in your Recently assigned`);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not take the tasks.'); }
  };
  const route = async (ids: string[], values: Record<string, unknown>, done: string) => {
    const results = await Promise.allSettled(ids.map((id) => api(`/api/o/task/${id}`, { method: 'PATCH', json: values })));
    setSelected([]); actions.refresh();
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) void message.warning(`${ids.length - failed} sent, ${failed} could not be changed.`); else void message.success(done);
  };
  const people = meta.people.filter((p) => p.status === 'active');
  const routeMenu = (ids: string[]) => ({
    items: [
      { key: 'people', type: 'group' as const, label: 'Give to a person', children: people.slice(0, 40).map((p) => ({ key: `u:${p.id}`, label: p.name })) },
      ...(queues.length ? [{ key: 'queues', type: 'group' as const, label: 'Send to a queue', children: queues.map((q) => ({ key: `q:${q.id}`, label: q.name })) }] : []),
    ],
    onClick: ({ key }: { key: string }) => {
      const [kind, id] = key.split(':');
      if (kind === 'u') void route(ids, { assignee_id: id }, `Given to ${people.find((p) => p.id === id)?.name ?? 'the person'}`);
      else void route(ids, { queue_id: id }, `Sent to ${queues.find((q) => q.id === id)?.name ?? 'the queue'}`);
    },
  });
  if (list.error) return <Alert type="error" showIcon title="The queue could not be loaded." action={<Button size="small" onClick={() => void list.refetch()}>Try again</Button>} />;
  if (list.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  const rows = ((list.data?.records ?? []) as unknown as TaskRow[]).sort(compareTasks);
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`Nothing is waiting in ${label}.`} />;
  return (
    <div className="tk-list">
      <div className="tk-list-head">
        <Checkbox checked={selected.length === rows.length} indeterminate={selected.length > 0 && selected.length < rows.length} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} aria-label="Select all" />
        <span className="tk-list-count">{selected.length ? `${selected.length} selected` : `${rows.length} waiting`}</span>
        {selected.length > 0 && <Button size="small" type="primary" icon={<UserAddOutlined />} onClick={() => void take(selected)}>Take selected</Button>}
        {selected.length > 0 && canRoute && <Dropdown trigger={['click']} menu={routeMenu(selected)}><Button size="small">Send to…</Button></Dropdown>}
      </div>
      {rows.map((t) => (
        <TaskRowView key={t.id} task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions}
          leading={<Checkbox className="tk-select" checked={selected.includes(t.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, t.id] : selected.filter((x) => x !== t.id))} aria-label={`Select ${t.subject}`} />}
          trailing={<Button size="small" onClick={() => void take([t.id])}>Take it</Button>} />
      ))}
    </div>
  );
}

/** One person's open tasks, opened from Workload (Asana Workload: a person's row opens their tasks). */
function PersonList({ personId, openId, onOpen }: { personId: string; openId: string | null; onOpen: (id: string) => void }) {
  const { meta, personName } = useMeta();
  const actions = useTaskActions(onOpen);
  const today = todayIso(meta.agency.timezone);
  const people = meta.people.filter((p) => p.status === 'active');
  const list = useQuery({ queryKey: ['records', 'task', 'person', personId], queryFn: () => listRecords('task', { filters: [{ field: 'assignee_id', op: 'eq', value: personId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 500 }) });
  if (list.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  const rows = ((list.data?.records ?? []) as unknown as TaskRow[]).sort(compareTasks);
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`${personName(personId)} has no open tasks.`} />;
  return (
    <div className="tk-list">
      {rows.map((t) => (
        <TaskRowView key={t.id} task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions}
          trailing={<Select size="small" variant="borderless" className="tk-assignee" value={t.assignee_id} showSearch={{ optionFilterProp: 'label' }} options={people.map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => void actions.patch(t, { assignee_id: v }, `Given to ${personName(v)}`)} aria-label={`Reassign ${t.subject}`} popupMatchSelectWidth={220} />} />
      ))}
    </div>
  );
}
