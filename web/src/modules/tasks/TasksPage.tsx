// Tasks (docs/requirements/tasks-rebuild-precedents.md). The left list has My tasks (Asana's My Tasks: only my own
// tasks, in sections), the team queues I belong to with their counts (Salesforce queues; counts beside names as in
// Epic In Basket folders), Unassigned for supervisors, and Workload for supervisors (Asana Workload). Recently deleted
// sits apart at the bottom (TASK-023). Completing a workflow task moves its workflow on.
import { UserAddOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Modal, Popover, Select, Skeleton, Space, Tag, Dropdown } from 'antd';
import dayjs from 'dayjs';
import { Fragment, Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Bundled } from './Bundled';
import { Clear } from './Clear';
import { Fixes } from './Fixes';
import { groupTasks } from './grouping';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { agencyToday, count } from '../../lib/format';
import { listEvery, useRecord } from '../../lib/records';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Notice, Page } from '../../ui/Page';
import { ListHead, ListSearch, NewButton, ViewSwitch } from '../../ui/ListBar';
import { MyTasks, type MyFilter, type MyLayout, type MyShow, type MySort } from './MyTasks';
import { Deleted, Workload } from './TaskExtras';
import { Face } from '../../ui/Face';
import { TaskSummaryButton, useTaskSummary } from './Summary';
import { TaskCreate } from './TaskCreate';
import { TaskDrawer } from './TaskDrawer';
import { useSize } from '../../ui/size';
import { useRun } from './run';
import { States } from '../../platform/Views';
import { act } from '../../lib/act';
import { RequestList, RequestPanel } from '../workflow/approvals/Requests';
import { useApprovalActions } from '../workflow/approvals/common';
import { matching, useWaitingRows, WaitingRows, type Kind } from './Waiting';
import { usePrintTasks } from './print';
import { groupFields, type GroupField } from './grouping';
import { QuickRow } from './QuickRow';
import { BesideTask, TaskRowView, useLeading, useTaskActions } from './TaskRowView';
import { useTyped } from '../../ui/antd';
import { compareTasks, type TaskRow, useOff } from './taskUtils';
import '../../styles/tasks.css';

// Views of their own beside the list of what waits: what this person asked for, what is finished, requests about the calendar, releases of reports, and how billing stands for their own services.
const SchedulingRequests = lazy(() => import('../calendar/RequestsPage').then((m) => ({ default: m.SchedulingRequests })));
const ReportReleases = lazy(() => import('../reports/Approvals').then((m) => ({ default: m.ReportReleases })));
const MyServices = lazy(() => import('../billing/MyServices').then((m) => ({ default: m.MyServices })));
const OWN: Record<string, string> = { asked: 'Asked by me', finished: 'Finished approvals', scheduling: 'Scheduling requests', releases: 'Report releases', services: 'My services' };

interface Queue { id: string; name: string; description: string | null; color: string | null; open: number; member: boolean; memberCount: number }
interface Queues { queues: Queue[]; unassigned: number | null; canRoute: boolean; /** This person's own tasks, counted on the server (api modules/tasks/standing.ts). */ mine: { open: number; due_today: number; late: number; snoozed: number; now: string[] } }

export function TasksPage() {
  const { can, personName, picklist, object } = useMeta();
  const [params, setParams] = useSearchParams();
  // Addresses from before (a member's "all tasks", an older notification) still open something.
  const asked = params.get('view') ?? 'my';
  const mayTasks = can('task.view');
  const own = ['asked', 'finished', ...(can('calendar_event.view') ? ['scheduling'] : []), ...(can('reports.view') ? ['releases'] : []), ...(can('note.view') ? ['services'] : [])];
  const view = params.get('member') ? 'member' : [...(mayTasks ? ['my', 'queue', 'unassigned', 'workload', 'person', 'deleted'] : ['my']), ...own].includes(asked) ? asked : 'my';
  // One list: tasks, approvals and billing fixes. `kind` leaves one sort of them. Who has no tasks sees what waits for a decision or a fix.
  const waitingRows = useWaitingRows(); const askedKind = params.get('kind');
  const kind: Kind = askedKind === 'fix' ? 'fix' : askedKind === 'approve' ? 'approve' : !mayTasks ? (waitingRows.fixes.length && !waitingRows.approvals.length ? 'fix' : 'approve') : askedKind === 'task' ? 'task' : 'all';
  const requestId = params.get('request');
  const memberId = params.get('member');
  const member = useRecord('member', view === 'member' && can('member.view') ? memberId! : undefined).data;
  const queueId = params.get('queue');
  const personId = params.get('person');
  const openId = params.get('task');
  const layout = (['board', 'calendar', 'timeline'].includes(params.get('layout') ?? '') ? params.get('layout') : 'list') as MyLayout;
  const show = (['completed', 'all'].includes(params.get('show') ?? '') ? params.get('show') : 'incomplete') as MyShow;
  const fields = groupFields(object('task')?.fields ?? []); const isGroupField = (v: string | null) => fields.some((f) => f.value === v);
  const sort = (['due', 'priority', 'alpha', 'created', 'updated'].includes(params.get('sort') ?? '') || fields.some((f) => f.field && f.value === params.get('sort')) ? params.get('sort') : 'manual') as MySort;
  const group: GroupField | null = isGroupField(params.get('group')) ? params.get('group') : null;
  const then: GroupField | null = group && isGroupField(params.get('then')) ? params.get('then') : null;
  const [selecting, setSelecting] = useState(false);
  // The address as it stands at this moment: a step that comes late (the search) must not put back what changed meanwhile.
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(window.location.search); for (const [k, v] of Object.entries(patch)) { if (v === null) n.delete(k); else n.set(k, v); } setParams(n, { replace: true }); };
  const open = (id: string | null) => set({ task: id });
  // On a computer the list and the open task stand side by side (Asana's list with its task, Lightfield): the first one is open until another is chosen. A narrower page and the other layouts open a panel.
  const [first, setFirst] = useState<string | null | undefined>(undefined);
  const tasksHere = view === 'my' ? layout === 'list' && mayTasks && (askedKind !== 'approve' && askedKind !== 'fix') : ['queue', 'unassigned', 'person', 'member'].includes(view);
  const shown = openId ?? (tasksHere ? first : null); const beside = useSize() === 'web' && (view !== 'my' || (layout === 'list' && askedKind !== 'fix')) && shown !== null;
  const pane = useMemo(() => ({ on: beside, first: setFirst }), [beside]); const { note: typing, ask } = useTyped(beside);
  const choose = (id: string | null) => (beside && id !== shown ? ask(() => open(id)) : open(id));
  const [creating, setCreating] = useState(false);
  const [createDue, setCreateDue] = useState<string | null>(null);
  const actions = useTaskActions((id) => open(id));
  const approving = useApprovalActions(() => { if (requestId) set({ request: null }); });
  // Requests that wait under a view of their own are counted on it (the same figures as Home).
  const waits = useQuery({ queryKey: ['home', 'waiting'], queryFn: () => act<{ lines: Array<{ key: string; count: number }> }>('get_waiting_work', {}), staleTime: 60_000 }); const waiting = (...keys: string[]) => (waits.data?.lines ?? []).filter((l) => keys.includes(l.key)).reduce((n, l) => n + l.count, 0);
  usePrintTasks(openId);
  const queues = useQuery({ queryKey: ['tasks', 'queues'], queryFn: () => api<Queues>('/api/tasks/queues'), refetchInterval: 60_000, enabled: mayTasks });
  // What is due today or late, in the order a person would take it.
  const summary = useTaskSummary('first'); const { run, start } = useRun(); const dueNow = can('task.edit') ? queues.data?.mine.now ?? [] : [];
  const supervisor = Boolean(queues.data?.canRoute);
  const queue = queues.data?.queues.find((q) => q.id === queueId);

  const title = view === 'queue' ? (queue?.name ?? 'Queue') : view === 'unassigned' ? 'Unassigned' : view === 'workload' ? 'Workload' : view === 'person' && personId ? personName(personId) : view === 'deleted' ? 'Recently deleted' : view === 'member' ? 'Member tasks' : OWN[view] ?? 'My tasks';
  const go = (patch: Record<string, string | null>) => set({ view: null, queue: null, person: null, member: null, task: null, kind: null, tab: null, list: null, days: null, mark: null, ...patch });
  // The whole of the one list: a task that an approval or a fix already stands for counts once. Under "Tasks" every task shows, as Home counts them.
  // Approvals and fixes are open work without a type, a priority or a due date: they stand above the tasks in every layout while open work shows, and leave when one of those filters is on.
  const narrowed = ['type', 'priority', 'due'].some((k) => params.get(k)); const q = params.get('q') ?? ''; const { approvals: allApprovals, fixes: allFixes } = waitingRows;
  const found = useMemo(() => matching({ approvals: allApprovals, fixes: allFixes }, q), [allApprovals, allFixes, q]);
  // A task leaves the list only for a row that is really shown: when the search finds the task and not its approval or fix, the task stays.
  const same = useMemo(() => [...new Set([...found.approvals, ...found.fixes].map((r) => r.task_id).filter((id): id is string => Boolean(id)))], [found]);
  const withOthers = show !== 'completed' && !narrowed; const together = kind === 'all' && withOthers;
  const everything = (queues.data?.mine.open ?? 0) + waitingRows.approvals.length + waitingRows.fixes.length - (mayTasks ? waitingRows.same.length : 0);
  // The buttons count what the list shows: the tasks as the status, the search and the filters leave them, said by the list itself.
  const [tally, setTally] = useState<{ kept: number; hidden: number } | null>(null); const usual = !narrowed && show === 'incomplete' && !params.get('q');
  const tasksNow = tally?.kept ?? (usual ? queues.data?.mine.open : undefined); const sameNow = withOthers ? tally?.hidden ?? (usual && mayTasks ? same.length : 0) : 0;
  // The parts add up to All: a task that an approval or a fix stands for is counted there, not under Tasks.
  const others = tasksNow === undefined ? undefined : tasksNow - sameNow;
  const counts = { task: others, approve: found.approvals.length, fix: found.fixes.length, all: others === undefined ? undefined : others + (withOthers ? found.approvals.length + found.fixes.length : 0) };
  const releases = useQuery({ queryKey: ['reports', 'releases'], queryFn: () => api<{ releases: Array<{ status: string; requested_by: string; names_members: boolean }>; canApprove: boolean; canApproveNames: boolean; me: string }>('/api/reports/releases'), enabled: can('reports.view'), staleTime: 60_000 });
  const toRelease = (releases.data?.releases ?? []).filter((r) => r.status === 'requested' && r.requested_by !== releases.data!.me && (r.names_members ? releases.data!.canApproveNames : releases.data!.canApprove)).length;
  // A phone keeps the search box and one Filter button; a wider screen keeps status and sort in the row too.
  const size = useSize(); const phone = size === 'phone';
  // The ways to show the list go into the dots on a narrow screen.
  const small = phone || size === 'upright';
  const filtered = ['type', 'priority', 'due', 'show', 'sort', 'group'].filter((k) => params.get(k)).length;
  // What is typed is looked for a moment after the last key.
  const [typed, setTyped] = useState(params.get('q') ?? '');
  useEffect(() => { const wait = window.setTimeout(() => { if ((new URLSearchParams(window.location.search).get('q') ?? '') !== typed.trim()) set({ q: typed.trim() || null }); }, 300); return () => window.clearTimeout(wait); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps

  const showSelect = (
    <Select value={show} onChange={(v) => set({ show: v === 'incomplete' ? null : v })} aria-label="Status" className="tk-filter-sm"
      options={[{ value: 'incomplete', label: 'Open' }, { value: 'completed', label: 'Completed (30 days)' }, { value: 'all', label: 'All' }]} />
  );
  const sortSelect = layout !== 'calendar' && layout !== 'timeline' && (
    <Select value={sort} onChange={(v) => set({ sort: v === 'manual' ? null : v })} aria-label="Sort" className="tk-filter-sm"
      options={[{ value: 'manual', label: 'Manual order' }, { value: 'due', label: 'Sort: due date' }, { value: 'priority', label: 'Sort: priority' }, { value: 'alpha', label: 'Sort: A to Z' }, { value: 'created', label: 'Sort: newest' }, { value: 'updated', label: 'Sort: last updated' }, ...fields.filter((f) => f.field).map((f) => ({ value: f.value, label: `Sort: ${f.label.toLowerCase()}` }))]} />
  );
  const groupSelect = layout === 'list' && (
    <Select value={group ?? 'sections'} onChange={(v) => set({ group: v === 'sections' ? null : v, then: null })} aria-label="Group by" className="tk-filter-sm"
      options={[{ value: 'sections', label: 'My sections' }, ...fields.map((f) => ({ value: f.value, label: `By ${f.label.toLowerCase()}` }))]} />
  );
  // One line of filters for every width: status, sort and grouping stand with the other filters (the Members list does the same).
  const filterBox = (
    <div className="tk-filter-pop">
      <label className="tk-filter-field"><span>Status</span>{showSelect}</label>
      {sortSelect && <label className="tk-filter-field"><span>Sort</span>{sortSelect}</label>}
      {groupSelect && <label className="tk-filter-field"><span>Group by</span>{groupSelect}</label>}
      {layout === 'list' && group && <label className="tk-filter-field"><span>Then by</span><Select value={then ?? 'none'} onChange={(v) => set({ then: v === 'none' ? null : v })} options={[{ value: 'none', label: 'Nothing' }, ...fields.filter((f) => f.value !== group).map((f) => ({ value: f.value, label: f.label }))]} /></label>}
      <label className="tk-filter-field"><span>Type</span><Select allowClear placeholder="Any" value={params.get('type') ?? undefined} onChange={(v) => set({ type: v ?? null })} options={(picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} aria-label="Type" /></label>
      <label className="tk-filter-field"><span>Priority</span><Select allowClear placeholder="Any" value={params.get('priority') ?? undefined} onChange={(v) => set({ priority: v ?? null })} options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} aria-label="Priority" /></label>
      <label className="tk-filter-field"><span>Due</span><Select value={params.get('due') ?? 'any'} onChange={(v) => set({ due: v === 'any' ? null : v })} options={[{ value: 'any', label: 'Any due date' }, { value: 'week', label: 'Due this week' }, { value: 'overdue', label: 'Overdue' }]} aria-label="Due" /></label>
      {filtered > 0 && <Button type="link" onClick={() => set({ type: null, priority: null, due: null, show: null, sort: null, group: null, then: null })}>Clear filters</Button>}
    </div>
  );
  // The kinds are named only when there is something of them; with tasks alone the title says it all.
  const several = view === 'my' && (kind !== 'all' || waitingRows.approvals.length + waitingRows.fixes.length > 0);
  // The lists of tasks are the views of this one page (Attio: "My tasks" with its arrow): mine, the team's queues, and what I asked for or approve.
  const waitingOn = (key: string) => (key === 'scheduling' ? waiting('booking', 'time_off') : key === 'releases' ? toRelease : 0);
  const lists = [
    { key: 'my', name: 'My tasks', count: !several && (queues.data || !mayTasks) ? everything : undefined },
    ...(queues.data?.queues ?? []).map((q) => ({ key: `queue:${q.id}`, name: q.name, count: q.open || undefined })),
    supervisor && { key: 'unassigned', name: 'Unassigned', count: queues.data?.unassigned || undefined },
    supervisor && { key: 'workload', name: 'Workload' },
    ...own.map((key) => ({ key, name: OWN[key]!, count: waitingOn(key) || undefined })),
    mayTasks && { key: 'deleted', name: 'Recently deleted' },
    (view === 'member' || view === 'person') && { key: view, name: title },
  ];
  // In the list the approvals and fixes stand among its sections, under what is late; a board, calendar or timeline keeps them above.
  const apart = layout !== 'list';
  // On a phone the signs that move a task or a section stand on the rows only while the person arranges.
  const [arranging, setArranging] = useState(false);
  const tasksShown = view === 'my' && mayTasks && (kind === 'all' || kind === 'task');
  const layouts = [['list', 'List'], ['board', 'Board'], ['calendar', 'Calendar'], ['timeline', 'Timeline']] as const;
  // Beside the title on a computer, over the list on a phone: one row, never two rows of pills.
  const reviews = waiting('reviews');
  const kinds = several && <States value={kind} go={(v) => set({ kind: v === 'all' ? null : v, ...(v === 'approve' || v === 'fix' ? { type: null, priority: null, due: null, show: null } : {}) })} options={[mayTasks && { value: 'all', label: 'All', count: counts.all }, kind === 'task' && { value: 'task', label: 'Tasks', count: counts.task }, (found.approvals.length > 0 || kind === 'approve') && { value: 'approve', label: 'To approve', count: counts.approve }, (waitingRows.fixes.length > 0 || kind === 'fix') && { value: 'fix', label: 'On hold', count: counts.fix }]} />;
  const find = view === 'my' && <ListSearch what="tasks" value={typed} onChange={setTyped} open={phone} />;
  // A phone looks for a word in the same panel as the filters: the top bar has the one search sign.
  const set_ = filtered + (phone && typed.trim() ? 1 : 0);
  const filterButton = (tasksShown || (phone && view === 'my')) && <Popover trigger="click" placement={phone ? 'bottomRight' : 'bottomLeft'} content={phone ? <div className="tk-filter-pop">{find}{tasksShown && filterBox}</div> : filterBox}><Button type="text" icon={<Icon name="filter" />} className={set_ ? 'tk-filter-button ls-on' : 'tk-filter-button'} aria-label={phone ? 'Search and filter' : undefined}>{!phone && 'Filter'}{set_ > 0 && <b>{set_}</b>}</Button></Popover>;
  return (
    <Page className={phone ? `tk-page ss-list ls-led tk-phone${arranging ? ' is-arranging' : ''}` : `tk-page ss-list ls-led${openId ? ' is-picked' : ''}`}>
      <ListHead title={title} about={view === 'member' && member && !phone ? <Link to={`/o/member/${member.id}`}>{String(member._name)}</Link> : undefined}
        view={<ViewSwitch label="List" views={lists} value={view === 'queue' ? `queue:${queueId}` : view} onChange={(key) => go(key === 'my' ? {} : key.startsWith('queue:') ? { view: 'queue', queue: key.slice(6) } : key === 'person' || key === 'member' ? { view: key, person: personId || null, member: params.get('member') } : { view: key })} />}
        actions={<>
          <MoreActions items={[
            ...(tasksShown && dueNow.length > 0 && !run ? [{ key: 'queue', label: 'Go through due tasks one by one', onClick: () => start(dueNow) }] : []),
            ...(tasksShown && dueNow.length > 0 && summary.item ? [summary.item] : []),
            ...(tasksShown && small ? layouts.filter(([l]) => l !== layout).map(([l, name]) => ({ key: `layout-${l}`, label: `Show as ${name.toLowerCase()}`, onClick: () => set({ layout: l === 'list' ? null : l }) })) : []),
            ...(tasksShown && layout === 'list' ? [{ key: 'select', label: selecting ? 'Stop selecting' : 'Select tasks', onClick: () => setSelecting(!selecting) }] : []),
            ...(tasksShown && phone && layout === 'list' ? [{ key: 'arrange', label: arranging ? 'Stop arranging' : 'Arrange sections and tasks', onClick: () => setArranging(!arranging) }] : []),
            ...(mayTasks ? [{ key: 'all', label: <Link to="/o/task">Search all tasks</Link> }] : []),
            ...(supervisor && can('setup.customize') ? [{ key: 'queues', label: <Link to="/o/task_queue">Team queues</Link> }] : []),
            ...(can('feature.print') && !['workload', 'deleted', ...Object.keys(OWN)].includes(view) ? [{ key: 'print', label: 'Print', onClick: () => window.print() }] : []),
          ]} />
          {/* A phone's bar has room for the whole name of the list where nothing new is written in it. */}
          {can('task.create') && !(phone && (view === 'deleted' || view in OWN)) && <NewButton words="New task" onClick={() => setCreating(true)} />}
        </>}>
        {!phone && <>{kinds}<span className="tk-tools">{find}{filterButton}
          {tasksShown && !small && <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [layout], items: layouts.map(([key, label]) => ({ key, label })), onClick: ({ key }) => set({ layout: key === 'list' ? null : key }) }}><Button type="text" icon={<Icon name="down" size={12} />} iconPlacement="end" aria-label={`Show as: ${layouts.find(([l]) => l === layout)![1]}`}>{layouts.find(([l]) => l === layout)![1]}</Button></Dropdown>}
        </span></>}
      </ListHead>
      <h2 className="tk-print-title">{title}</h2>
      {phone && view === 'member' && member && <Link to={`/o/member/${member.id}`} className="tk-about"><Face name={String(member._name)} size="head" /><strong>{String(member._name)}</strong><Icon name="right" size={20} /></Link>}
      {phone && view === 'my' && <div className="tk-kinds">{kinds || (reviews > 0 ? <Link to="/supervision" className="tk-review"><b>{reviews}</b>For your review<Icon name="right" size={12} /></Link> : <span className="l-quiet">{counts.all === undefined ? '' : count(counts.all, 'task')}</span>)}{filterButton}</div>}
      {view === 'my' && (!phone || kinds) && (kind === 'all' || (kind === 'approve' && counts.approve > 0)) && reviews > 0 && <Notice of={[{ tone: 'info', title: `For your review: ${reviews}`, action: <Link to="/supervision">Open supervision</Link> }]} />}
      <BesideTask value={pane}>
      <div className={beside ? 'tk-layout is-beside' : 'tk-layout'}>
        <section className={beside ? 'tk-beside' : 'l-grid l-g10 l-one l-min0'}>
          {view === 'my' ? <>
            {waitingRows.failed ? <Nothing title="Approvals and charges on hold could not be loaded" action={<Button onClick={waitingRows.again}>Try again</Button>} /> : kind === 'fix' && size === 'web' && found.fixes.length > 0 ? <Fixes fixes={found.fixes} onTask={choose} /> : (kind === 'approve' || kind === 'fix') && <WaitingRows rows={found} kind={kind} openId={shown ?? null} onTask={choose} onRequest={(id) => set({ request: id })} actions={approving} />}
            {(kind === 'approve' || kind === 'fix') && (kind === 'approve' ? counts.approve : counts.fix) === 0 && !waitingRows.failed && (kind === 'approve' && reviews > 0 ? <Clear title={`${reviews} for your review`} action={<Link to="/supervision"><Button type="primary">Open supervision</Button></Link>} /> : <Clear title={kind === 'approve' ? 'No requests for you' : 'Nothing on hold'} />)}
            {mayTasks && (kind === 'all' || kind === 'task') && <MyTasks waiting={together && !apart && !waitingRows.failed && found.approvals.length + found.fixes.length > 0 ? <WaitingRows rows={found} kind={kind} openId={shown ?? null} onTask={choose} onRequest={(id) => set({ request: id })} actions={approving} /> : undefined} onCount={(kept, hidden) => setTally({ kept, hidden })} same={same} hide={withOthers} layout={layout} show={show} sort={sort} group={group} then={then} selecting={selecting} openId={shown ?? null} onOpen={choose} filter={{ q: params.get('q') ?? '', type: params.get('type'), priority: params.get('priority'), due: (['week', 'overdue'].includes(params.get('due') ?? '') ? params.get('due') : null) as MyFilter['due'] }} onAddOnDay={(day) => { setCreateDue(day); setCreating(true); }} />}
            {/* Beside a board, a calendar or a timeline the approvals and fixes stand under it. */}
            {together && apart && !waitingRows.failed && <WaitingRows rows={found} kind={kind} openId={shown ?? null} onTask={choose} onRequest={(id) => set({ request: id })} actions={approving} />}
          </>
            : view === 'queue' && queueId ? <QueueList filter={{ field: 'queue_id', op: 'eq', value: queueId }} label={queue?.name ?? 'queue'} canRoute={supervisor} queues={queues.data?.queues ?? []} openId={shown ?? null} onOpen={choose} />
              : view === 'unassigned' ? <QueueList filter={{ field: 'queue_id', op: 'is_empty' }} label="Unassigned" canRoute={supervisor} queues={queues.data?.queues ?? []} openId={shown ?? null} onOpen={choose} />
                : view === 'workload' ? <Workload onPerson={(id) => set({ view: 'person', person: id, day: null })} onDay={(id, day) => set({ view: 'person', person: id, day })} />
                  : view === 'person' && personId ? <PersonList personId={personId} day={params.get('day')} openId={shown ?? null} onOpen={choose} />
                    : view === 'deleted' ? <Deleted onRestore={(id) => void actions.restore([id])} />
                    : view === 'asked' || view === 'finished' ? <RequestList which={view === 'asked' ? 'mine' : 'history'} onOpen={(id) => set({ request: id })} actions={approving} />
                    : view === 'scheduling' || view === 'releases' || view === 'services' ? <Suspense fallback={<Skeleton active paragraph={{ rows: 6 }} />}>{view === 'scheduling' ? <SchedulingRequests /> : view === 'releases' ? <ReportReleases /> : <MyServices />}</Suspense>
                    : view === 'member' && memberId ? <MemberList memberId={memberId} openId={shown ?? null} onOpen={choose} />
                      : null}
        </section>
        {beside && <div className="ss-contents" onInputCapture={typing}>{shown ? <TaskDrawer pane key={shown} taskId={shown} onClose={() => open(null)} onComplete={(t) => { void actions.complete(t).then(() => open(null)); }} onChanged={actions.refresh} onOpenTask={choose} onDeleted={(t) => { actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} /> : <section className="tk-pane"><Skeleton active /></section>}</div>}
      </div>
      </BesideTask>
      <TaskDrawer taskId={beside ? null : openId} onClose={() => open(null)} onChanged={actions.refresh} onOpenTask={(id) => open(id)}
        onDeleted={(t) => { actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />
      {requestId && <RequestPanel id={requestId} onClose={() => set({ request: null })} actions={approving} />}
      {approving.element}{summary.element}
      <TaskCreate open={creating} due={createDue} onClose={() => { setCreating(false); setCreateDue(null); }} onCreated={(id) => { actions.refresh(); open(id); }} queueId={view === 'queue' ? queueId : null} memberId={view === 'member' ? memberId : null} />
    </Page>
  );
}

/** A queue's waiting tasks (no person yet), with Take it and Take selected (Salesforce "Accept"), and routing for supervisors. */
function QueueList({ filter, label, canRoute, queues, openId, onOpen }: { filter: { field: string; op: 'eq' | 'is_empty'; value?: string }; label: string; canRoute: boolean; queues: Queue[]; openId: string | null; onOpen: (id: string) => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const actions = useTaskActions(onOpen);
  const [selected, setSelected] = useState<string[]>([]);
  const [assigning, setAssigning] = useState<string[] | null>(null);
  const [below, setBelow] = useState<string | null>(null);
  // Declined, or the same as another: the queue closes it with the reason (TASK-061).
  const [turning, setTurning] = useState<{ id: string; as: 'Declined' | 'Duplicate' } | null>(null);
  const [why, setWhy] = useState('');
  const [sortBy, setSortBy] = useState<'age' | 'due' | 'priority'>('age');
  const today = agencyToday();
  const list = useQuery({
    queryKey: ['records', 'task', 'queue', filter],
    queryFn: () => listEvery('task', { filters: [filter as never, { field: 'assignee_id', op: 'is_empty' }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }] }),
    refetchInterval: 60_000,
  });
  const take = async (ids: string[]) => {
    try {
      const r = await api<{ taken: number; skipped: Array<{ id: string; reason: string }> }>('/api/tasks/take', { json: { ids } });
      setSelected([]); actions.refresh();
      if (r.skipped.length) void message.warning(`${r.taken} taken. ${r.skipped.length} not taken: ${r.skipped[0]!.reason}`);
      else void message.success(r.taken === 1 ? 'Task taken. It’s in Recently assigned.' : `${r.taken} tasks taken. They’re in Recently assigned.`);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not take tasks.'); }
  };
  const route = async (ids: string[], values: Record<string, unknown>, done: string) => {
    const results = await Promise.allSettled(ids.map((id) => api(`/api/o/task/${id}`, { method: 'PATCH', json: values })));
    setSelected([]); actions.refresh();
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) void message.warning(`${ids.length - failed} sent, ${failed} could not be changed.`); else void message.success(done);
  };
  const off = useOff();
  const people = meta.people.filter((p) => p.status === 'active');
  const choices = [
    { label: 'People', options: people.map((p) => ({ value: `u:${p.id}`, label: off(p.id, p.name) })) },
    ...(queues.length ? [{ label: 'Team queues', options: queues.map((q) => ({ value: `q:${q.id}`, label: q.name })) }] : []),
  ];
  const assign = (value: string) => {
    const ids = assigning ?? []; setAssigning(null);
    const [kind, id] = value.split(':');
    if (kind === 'u') void route(ids, { assignee_id: id }, `Assigned to ${people.find((p) => p.id === id)?.name ?? 'user'}`);
    else void route(ids, { queue_id: id }, `Moved to ${queues.find((q) => q.id === id)?.name ?? 'queue'}`);
  };
  useLeading(list.isPending ? undefined : [...((list.data?.records ?? []) as unknown as TaskRow[])].sort((a, b) => (sortBy === 'age' ? String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) : compareTasks(a, b)))[0]?.id ?? null);
  if (list.error) return <Failed what="The queue could not be loaded" retry={() => void list.refetch()} />;
  if (list.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  const PRIORITY: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
  const all = (list.data?.records ?? []) as unknown as TaskRow[];
  // Oldest first by default, as a queue is worked (Salesforce queue list views sort by age).
  const rows = [...all].sort(sortBy === 'due' ? compareTasks : sortBy === 'priority' ? (a, b) => (PRIORITY[a.priority ?? 'normal'] ?? 2) - (PRIORITY[b.priority ?? 'normal'] ?? 2) || compareTasks(a, b) : (a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
  if (!rows.length) return <Clear title={`No tasks in ${label}`} />;
  const age = (iso: unknown) => { const d = dayjs(today).diff(dayjs(String(iso ?? today)).format('YYYY-MM-DD'), 'day'); return d <= 0 ? 'today' : d === 1 ? '1 day' : `${d} days`; };
  return (
    <div className="tk-list">
      <div className="tk-list-head">
        <Checkbox checked={selected.length === rows.length} indeterminate={selected.length > 0 && selected.length < rows.length} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} aria-label="Select all" />
        <span className="l-quiet l-tiny">{selected.length ? `${selected.length} selected` : `${rows.length} waiting`}</span>
        {selected.length > 0 && <Button size="small" icon={<UserAddOutlined />} onClick={() => void take(selected)}>Take selected</Button>}
        {selected.length > 0 && canRoute && <Button size="small" onClick={() => setAssigning(selected)}>Assign</Button>}
        <Select size="small" value={sortBy} onChange={setSortBy} className="tk-queue-sort" aria-label="Sort" options={[{ value: 'age', label: 'Oldest first' }, { value: 'due', label: 'Due date' }, { value: 'priority', label: 'Priority' }]} />
      </div>
      {rows.map((t) => (
        <Fragment key={t.id}>
        <TaskRowView task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions} canComplete={false} onAddBelow={filter.value ? () => setBelow(t.id) : undefined}
          leading={<Checkbox className="tk-select" checked={selected.includes(t.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, t.id] : selected.filter((x) => x !== t.id))} aria-label={`Select ${t.subject}`} />}
          trailing={<Space size={4} className="tk-acts"><Tag className="tk-age">In queue {age(t.created_at)}</Tag><Button size="small" onClick={() => void take([t.id])}>Take</Button>{canRoute && <Dropdown trigger={['click']} menu={{ items: [{ key: 'Declined', label: 'Decline' }, { key: 'Duplicate', label: 'Mark as duplicate' }], onClick: ({ key }) => { setWhy(''); setTurning({ id: t.id, as: key as 'Declined' | 'Duplicate' }); } }}><Button size="small" type="text" icon={<Icon name="more" />} aria-label={`More for ${t.subject}`} /></Dropdown>}{canRoute && <Button size="small" onClick={() => setAssigning([t.id])} aria-label={`Assign ${t.subject}`}>Assign</Button>}</Space>} />
        {below === t.id && <QuickRow today={today} label={`Add task below ${t.subject}`} values={{ assignee_id: null, queue_id: filter.value }} autoFocus onClose={() => setBelow(null)} onAdded={(id) => { setBelow(id); actions.refresh(); }} />}
        </Fragment>
      ))}
      <Modal open={turning !== null} title={turning?.as === 'Duplicate' ? 'Mark as duplicate' : 'Decline task'} okText={turning?.as === 'Duplicate' ? 'Mark as duplicate' : 'Decline'} okButtonProps={{ disabled: !why.trim() }} destroyOnHidden
        onCancel={() => setTurning(null)} onOk={() => { if (turning) void route([turning.id], { status: 'cancelled', cancel_reason: `${turning.as}: ${why.trim()}` }, turning.as === 'Duplicate' ? 'Closed as a duplicate' : 'Declined'); setTurning(null); }}>
        <label htmlFor="queue-why">Reason</label><Input id="queue-why" value={why} maxLength={400} autoFocus onChange={(e) => setWhy(e.target.value)} />
      </Modal>
      <Modal open={assigning !== null} title={assigning && assigning.length > 1 ? `Assign ${assigning.length} tasks` : 'Assign task'} onCancel={() => setAssigning(null)} footer={null} destroyOnHidden width={420}>
        <Select autoFocus defaultOpen showSearch={{ optionFilterProp: 'label' }} className="ss-full" placeholder="Person or team queue" options={choices} onChange={assign} aria-label="Assign to" />
      </Modal>
    </div>
  );
}

/** One person's open tasks, opened from Workload (Asana Workload: a person's row opens their tasks). */
function PersonList({ personId, day, openId, onOpen }: { personId: string; day: string | null; openId: string | null; onOpen: (id: string) => void }) {
  const { meta, personName } = useMeta();
  const actions = useTaskActions(onOpen);
  const [below, setBelow] = useState<string | null>(null);
  const today = agencyToday();
  const off = useOff();
  const people = meta.people.filter((p) => p.status === 'active');
  const list = useQuery({ queryKey: ['records', 'task', 'person', personId, day], queryFn: () => listEvery('task', { filters: [{ field: 'assignee_id', op: 'eq', value: personId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }, ...(day ? [{ field: 'due_date', op: 'eq' as const, value: day }] : [])], sort: [{ field: 'due_date', dir: 'asc' }] }) });
  useLeading(list.isPending ? undefined : ((list.data?.records ?? []) as unknown as TaskRow[]).slice().sort(compareTasks)[0]?.id ?? null);
  if (list.error) return <Failed what="Tasks could not be loaded" retry={() => void list.refetch()} />;
  if (list.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  const rows = ((list.data?.records ?? []) as unknown as TaskRow[]).sort(compareTasks);
  if (!rows.length) return <Clear title="No open tasks" />;
  const row = (t: TaskRow) => (
        <Fragment key={t.id}>
        <TaskRowView task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions} onAddBelow={() => setBelow(t.id)}
          trailing={<Dropdown trigger={['click']} menu={{ className: 'tk-people', selectedKeys: t.assignee_id ? [t.assignee_id] : [], items: [{ type: 'group', label: 'Assign to', children: people.map((p) => ({ key: p.id, label: off(p.id, p.name) })) }],
            onClick: ({ key: v }) => { const before = t.assignee_id; void actions.patch(t, { assignee_id: v }).then(() => actions.undoable(`Assigned to ${personName(v)}`, () => void actions.patch(t, { assignee_id: before }, 'Assignment restored'))); } }}>
            <Button size="small" type="text" icon={<Icon name="more" />} aria-label={`Assign ${t.subject}`} />
          </Dropdown>} />
        {below === t.id && <QuickRow today={today} label={`Add task below ${t.subject}`} values={{ assignee_id: personId, due_date: day }} autoFocus onClose={() => setBelow(null)} onAdded={(id) => { setBelow(id); actions.refresh(); }} />}
        </Fragment>
  );
  // By when, as everywhere: what is late stands first, under its own name.
  return (
    <div className="tk-list tk-list-my">
      {groupTasks(rows, 'due', null, today, (_, v) => v).map((g) => <section key={g.key} className={`tk-group tk-section${g.key === 'd0' ? ' is-late' : ''}`} aria-label={g.key === 'd0' ? 'Late' : g.name}>
        <div className="tk-section-head"><span className="tk-section-toggle"><span className="tk-section-name">{g.key === 'd0' ? 'Late' : g.name}</span> <span className="tk-group-count">{g.rows.length}</span></span></div>
        <Bundled rows={g.rows} row={row} />
      </section>)}
      <div className="tk-after"><TaskSummaryButton purpose="handover" userId={personId} name={personName(personId)} /></div>
    </div>
  );
}

const Failed = ({ what, retry }: { what: string; retry: () => void }) => <Nothing title={what} action={<Button onClick={retry}>Try again</Button>} />;

/** The open tasks of one member, reached from the member's page ("All tasks"). */
function MemberList({ memberId, openId, onOpen }: { memberId: string; openId: string | null; onOpen: (id: string) => void }) {
  const actions = useTaskActions(onOpen);
  const [below, setBelow] = useState<string | null>(null);
  const today = agencyToday();
  const list = useQuery({ queryKey: ['records', 'task', 'member', memberId], queryFn: () => listEvery('task', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }] }) });
  useLeading(list.isPending ? undefined : ((list.data?.records ?? []) as unknown as TaskRow[]).slice().sort(compareTasks)[0]?.id ?? null);
  if (list.error) return <Failed what="Tasks could not be loaded" retry={() => void list.refetch()} />;
  if (list.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  const rows = ((list.data?.records ?? []) as unknown as TaskRow[]).sort(compareTasks);
  if (!rows.length) return <Clear title="No open tasks" />;
  return (
    <div className="tk-list tk-list-my">{groupTasks(rows, 'due', null, today, (_, v) => v).map((g) => <section key={g.key} className={`tk-group tk-section${g.key === 'd0' ? ' is-late' : ''}`} aria-label={g.key === 'd0' ? 'Late' : g.name}>
      <div className="tk-section-head"><span className="tk-section-toggle"><span className="tk-section-name">{g.key === 'd0' ? 'Late' : g.name}</span> <span className="tk-group-count">{g.rows.length}</span></span></div>
      {g.rows.map((t) => (
        <Fragment key={t.id}>
          <TaskRowView task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions} showAssignee onAddBelow={() => setBelow(t.id)} />
          {below === t.id && <QuickRow today={today} label={`Add task below ${t.subject}`} values={{ member_id: memberId }} autoFocus onClose={() => setBelow(null)} onAdded={(id) => { setBelow(id); actions.refresh(); }} />}
        </Fragment>
      ))}
    </section>)}</div>
  );
}
