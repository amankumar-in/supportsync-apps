// "Workflow work": every workflow step waiting on me or my team, and for supervisors the open and overdue steps by person.
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Empty, Grid, Input, Progress, Result, Segmented, Select, Skeleton, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { daysBetween, DueCell, KIND_LABEL, NotConfirmedTag, SourceChips, StatusTag, useWorkflowRefresh } from './runtime/common';
import { StepButtons, useStepActions, type ActionStep, type StepActionsApi } from './runtime/StepActions';
import { StepDrawer } from './runtime/StepDrawer';
import type { StepView, WorkItem } from './types';

type Scope = 'me' | 'team' | 'all' | 'user';
type Filter = 'next' | 'overdue' | 'due_soon' | 'unassigned' | 'blocked';
interface WorkResult { scope: Scope; filter: Filter; today: string; items: WorkItem[]; counts: { total: number; overdue: number; dueToday: number; unassigned: number; blocked: number } }
interface Summary { today: string; byPerson: Array<{ owner_id: string | null; name: string; open: number; overdue: number; due_soon: number }>; byPhase: Array<{ definition_id: string; phase_key: string; open: number; overdue: number; instances: number }>; byWorkflow: Array<{ id: string; name: string; running: number; completed: number }> }

const FILTERS: Array<{ value: Filter; label: string; hint: string }> = [
  { value: 'next', label: 'Everything open', hint: 'Every step that is ready or in progress' }, { value: 'overdue', label: 'Overdue', hint: 'Past a confirmed due date' }, { value: 'due_soon', label: 'Due in 7 days', hint: 'Due today or in the next week' },
  { value: 'unassigned', label: 'Nobody assigned', hint: 'Steps with no owner' }, { value: 'blocked', label: 'Blocked', hint: 'Steps that cannot move' },
];

/** A row in a work list holds less than a full step, so the full step is fetched the moment someone acts on it. */
function useRowActions() {
  const { message } = App.useApp();
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const withStep = async (item: WorkItem, run: (step: StepView) => void) => {
    setLoadingId(item.stepId);
    try { run((await api<{ step: StepView }>(`/api/workflow/steps/${item.stepId}`)).step); }
    catch (error) { message.error(error instanceof Error ? error.message : 'Could not open the step.'); }
    finally { setLoadingId(null); }
  };
  return { loadingId, withStep };
}

function asStep(item: WorkItem): ActionStep {
  // Enough to draw the buttons; anything that needs answers or evidence loads the full step first.
  return { id: item.stepId, title: item.title, kind: item.kind as ActionStep['kind'], status: item.status, outcomes: [], evidence: [], allowManual: true, completionMode: 'manual', owner: item.owner, dueDate: item.dueDate, deadline: item.deadline, waitingFor: null, taskId: item.taskId, humanSignature: false };
}

const workQuery = (scope: Scope, filter: Filter, object?: string, userId?: string) => {
  const params = new URLSearchParams({ scope, filter, limit: '500' });
  if (userId) params.set('userId', userId);
  if (object) params.set('object', object);
  return { queryKey: ['workflow', 'work', scope, userId ?? '', filter, object ?? ''], queryFn: () => api<WorkResult>(`/api/workflow/work?${params.toString()}`) };
};

function WorkList({ scope, userId, filter, object, search, canOverride, showOwner }: { scope: Scope; userId?: string; filter: Filter; object?: string; search: string; canOverride: boolean; showOwner: boolean }) {
  const { can, object: getObject } = useMeta();
  const screens = Grid.useBreakpoint();
  const actions = useStepActions(canOverride);
  const [openStep, setOpenStep] = useState<{ id: string; item: WorkItem } | null>(null);
  const { data, isLoading, error, refetch } = useQuery(workQuery(scope, filter, object, userId));
  const rows = useRowActions();
  // The list's own dialogs need the full step, so wrap the shared actions: load, then open.
  const lazyActions: StepActionsApi = { ...actions, open: (kind, step, outcome) => { const item = data?.items.find((i) => i.stepId === step.id); if (item && !('key' in step)) void rows.withStep(item, (full) => actions.open(kind, full, outcome)); else actions.open(kind, step, outcome); } };

  if (isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (error || !data) return <Empty description={error instanceof Error ? error.message : 'Could not load the work list.'}><Button onClick={() => void refetch()}>Try again</Button></Empty>;
  const term = search.trim().toLowerCase();
  const items = term ? data.items.filter((i) => `${i.title} ${i.subject.label ?? ''} ${i.workflow} ${i.owner?.name ?? ''}`.toLowerCase().includes(term)) : data.items;
  const empty = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={term ? 'Nothing matches your search.' : filter === 'next' ? 'No workflow steps are waiting here. You are all caught up.' : 'Nothing in this list.'} />;
  const subjectLink = (item: WorkItem) => <Link to={recordPath(item.subject.object, item.subject.id)}>{item.subject.label ?? getObject(item.subject.object)?.label ?? 'Open record'}</Link>;
  const due = (item: WorkItem) => <DueCell compact dueDate={item.dueDate} daysLeft={item.dueDate ? daysBetween(data.today, item.dueDate) : null} overdue={item.overdue} deadline={item.deadline} />;
  const buttons = (item: WorkItem) => {
    const step = asStep(item);
    const canEdit = can(`${item.subject.object}.edit`);
    // A decision shows "Answer", which loads the choices; everything else acts at once.
    return <StepButtons size="small" step={step} actions={{ ...lazyActions, busyId: actions.busyId ?? rows.loadingId }} canEdit={canEdit} canOverride={canOverride} onDetails={() => setOpenStep({ id: item.stepId, item })} />;
  };

  return (
    <>
      {items.length === 0 ? empty : screens.md ? (
        <Table<WorkItem>
          rowKey="stepId" size="middle" dataSource={items} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true, showTotal: (total) => `${total} steps` }}
          rowClassName={(item) => (item.overdue ? 'wf-row-overdue' : '')}
          columns={[
            {
              title: 'Step', key: 'title', width: 300,
              render: (_, item) => (
                <div className="wf-cell-step wf-cell-step-narrow">
                  <button type="button" className="wf-link-button" onClick={() => setOpenStep({ id: item.stepId, item })}>{item.kind === 'decision' ? `Decide: ${item.title}` : item.title}</button>
                  <span className="wf-cell-sub">
                    <StatusTag status={item.status} />
                    {item.kind !== 'action' && item.kind !== 'decision' && <Tag>{KIND_LABEL[item.kind] ?? item.kind}</Tag>}
                    {item.deadline?.label && <SourceChips labels={[item.deadline.label]} />}
                    {item.escalatedAt && <Tag color="error">Escalated</Tag>}
                  </span>
                  {item.blockedReason && <Typography.Text type="danger">{item.blockedReason}</Typography.Text>}
                </div>
              ),
            },
            { title: 'For', key: 'subject', width: 160, render: (_, item) => <>{subjectLink(item)}<div><Typography.Text type="secondary">{item.workflow}</Typography.Text></div></> },
            ...(showOwner ? [{ title: 'Owner', key: 'owner', width: 150, render: (_: unknown, item: WorkItem) => item.owner?.name ?? <Tag color="warning">Nobody assigned</Tag> }] : []),
            { title: 'Due', key: 'due', width: 190, sorter: (a: WorkItem, b: WorkItem) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'), render: (_: unknown, item: WorkItem) => due(item) },
            { title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_: unknown, item: WorkItem) => buttons(item) },
          ]}
        />
      ) : (
        <div className="wf-step-cards">
          {items.slice(0, 60).map((item) => (
            <article key={item.stepId} className={item.overdue ? 'wf-step-card wf-step-card-overdue' : 'wf-step-card'}>
              <button type="button" className="wf-link-button wf-step-title" onClick={() => setOpenStep({ id: item.stepId, item })}>{item.kind === 'decision' ? `Decide: ${item.title}` : item.title}</button>
              <div className="wf-step-card-meta"><StatusTag status={item.status} />{item.deadline?.display === 'not_confirmed' ? null : item.deadline?.label ? <SourceChips labels={[item.deadline.label]} /> : null}{item.escalatedAt && <Tag color="error">Escalated</Tag>}</div>
              <dl className="wf-step-facts">
                <div><dt>For</dt><dd>{subjectLink(item)} <Typography.Text type="secondary">· {item.workflow}</Typography.Text></dd></div>
                {showOwner && <div><dt>Owner</dt><dd>{item.owner?.name ?? 'Nobody assigned'}</dd></div>}
                <div><dt>Due</dt><dd>{due(item)}</dd></div>
              </dl>
              {buttons(item)}
            </article>
          ))}
        </div>
      )}
      {actions.element}
      <StepDrawer stepId={openStep?.id ?? null} onClose={() => setOpenStep(null)} actions={actions} canEdit={openStep ? can(`${openStep.item.subject.object}.edit`) : false} recordLink={openStep ? { to: recordPath(openStep.item.subject.object, openStep.item.subject.id), label: openStep.item.subject.label ?? 'Open record' } : undefined} />
    </>
  );
}

function SupervisorView({ canOverride }: { canOverride: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['workflow', 'summary'], queryFn: () => api<Summary>('/api/workflow/summary') });
  const [show, setShow] = useState<Filter>('overdue');
  if (isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (error || !data) return <Empty description={error instanceof Error ? error.message : 'Could not load the summary.'}><Button onClick={() => void refetch()}>Try again</Button></Empty>;
  const most = Math.max(1, ...data.byPerson.map((p) => p.open));
  const totalOverdue = data.byPerson.reduce((sum, p) => sum + p.overdue, 0);
  return (
    <div>
      <div className="wf-tiles">
        <div className="wf-tile wf-tile-static"><span className="wf-tile-n">{data.byPerson.reduce((sum, p) => sum + p.open, 0)}</span><span className="wf-tile-label">Open steps</span></div>
        <div className={totalOverdue ? 'wf-tile wf-tile-static wf-tile-danger' : 'wf-tile wf-tile-static'}><span className="wf-tile-n">{totalOverdue}</span><span className="wf-tile-label">Overdue</span></div>
        <div className="wf-tile wf-tile-static"><span className="wf-tile-n">{data.byPerson.reduce((sum, p) => sum + p.due_soon, 0)}</span><span className="wf-tile-label">Due in 7 days</span></div>
        <div className="wf-tile wf-tile-static"><span className="wf-tile-n">{data.byWorkflow.reduce((sum, w) => sum + w.running, 0)}</span><span className="wf-tile-label">Cases with a running workflow</span></div>
      </div>
      <div className="wf-filters">
        <Typography.Text type="secondary">When you open a person, show</Typography.Text>
        <Segmented value={show} onChange={(value) => setShow(value as Filter)} options={[{ value: 'overdue', label: 'Overdue steps' }, { value: 'due_soon', label: 'Due in 7 days' }, { value: 'next', label: 'All open steps' }]} />
      </div>
      <Table
        rowKey={(p) => p.owner_id ?? 'none'} size="middle" dataSource={data.byPerson} pagination={false} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No open workflow steps" /> }}
        expandable={{ expandedRowRender: (p) => <WorkList scope={p.owner_id ? 'user' : 'all'} userId={p.owner_id ?? undefined} filter={p.owner_id ? show : 'unassigned'} search="" canOverride={canOverride} showOwner={false} />, rowExpandable: () => true }}
        columns={[
          { title: 'Person', key: 'name', width: 220, render: (_, p) => (p.owner_id ? p.name : <Tag color="warning">Nobody assigned</Tag>) },
          { title: 'Open steps', key: 'open', width: 240, sorter: (a, b) => a.open - b.open, render: (_, p) => <span className="wf-load"><span className="ss-num">{p.open}</span><Progress percent={Math.round((p.open / most) * 100)} showInfo={false} size="small" aria-label={`${p.open} open steps`} /></span> },
          { title: 'Overdue', key: 'overdue', width: 120, sorter: (a, b) => a.overdue - b.overdue, defaultSortOrder: 'descend', render: (_, p) => (p.overdue ? <Tag color="error" variant="filled">{p.overdue}</Tag> : <span className="ss-empty">0</span>) },
          { title: 'Due in 7 days', key: 'soon', width: 140, sorter: (a, b) => a.due_soon - b.due_soon, render: (_, p) => (p.due_soon ? <Tag color="warning" variant="filled">{p.due_soon}</Tag> : <span className="ss-empty">0</span>) },
        ]}
      />
      <div className="wf-section-gap"><Typography.Title level={5} className="wf-section-title">Workflows</Typography.Title></div>
      <Table
        rowKey="id" size="small" dataSource={data.byWorkflow} pagination={false} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Workflow', dataIndex: 'name' }, { title: 'Running', dataIndex: 'running', width: 110 }, { title: 'Finished', dataIndex: 'completed', width: 110 },
          { title: 'Open steps by phase', key: 'phases', render: (_, w) => { const phases = data.byPhase.filter((p) => p.definition_id === w.id); return phases.length ? <span className="wf-chips">{phases.map((p) => <Tooltip key={p.phase_key} title={`${p.instances} ${p.instances === 1 ? 'case' : 'cases'}${p.overdue ? `, ${p.overdue} overdue` : ''}`}><Tag color={p.overdue ? 'error' : undefined} tabIndex={0}>Phase {p.phase_key.replace(/^p/, '')}: {p.open}</Tag></Tooltip>)}</span> : <span className="ss-empty">—</span>; } },
        ]}
      />
    </div>
  );
}

export function WorkPage() {
  const { meta, can } = useMeta();
  const refresh = useWorkflowRefresh();
  const [urlParams, setUrlParams] = useSearchParams();
  const access = meta.role.record_access;
  const overrideQuery = useQuery({ queryKey: ['workflow', 'calendar'], queryFn: () => api<{ settings?: { overrideRoles?: string[] } }>('/api/workflow/calendar'), staleTime: 5 * 60_000 });
  const canOverride = can('setup.customize') || Boolean(overrideQuery.data?.settings?.overrideRoles?.includes(meta.role.key));
  const tab = urlParams.get('tab') === 'team' && access === 'all' ? 'team' : 'list';
  const scopeParam = urlParams.get('scope');
  const scope: Scope = access === 'own' ? 'me' : scopeParam === 'team' ? 'team' : scopeParam === 'all' && access === 'all' ? 'all' : 'me';
  const filter = (FILTERS.some((f) => f.value === urlParams.get('filter')) ? urlParams.get('filter') : 'next') as Filter;
  const object = urlParams.get('object') ?? undefined;
  const [search, setSearch] = useState('');
  const open = useQuery(workQuery(scope, 'next', object));
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(urlParams);
    for (const [key, value] of Object.entries(patch)) { if (value === undefined || value === '') next.delete(key); else next.set(key, value); }
    setUrlParams(next, { replace: true });
  };
  const definitions = useQuery({ queryKey: ['workflow', 'definitions'], queryFn: () => api<{ definitions: Array<{ subject_object: string }> }>('/api/workflow/definitions'), staleTime: 60_000 });
  const objects = [...new Set((definitions.data?.definitions ?? []).map((d) => d.subject_object))].map((key) => ({ value: key, label: meta.objects.find((o) => o.key === key)?.plural ?? key }));
  if (definitions.error && !definitions.data) return <div className="ss-page"><Result status="warning" title="Could not load workflow work" subTitle={definitions.error instanceof Error ? definitions.error.message : undefined} extra={<Button onClick={() => void definitions.refetch()}>Try again</Button>} /></div>;

  const all = open.data?.items;
  const soon = (item: WorkItem) => Boolean(item.dueDate && open.data && daysBetween(open.data.today, item.dueDate) >= 0 && daysBetween(open.data.today, item.dueDate) <= 7);
  const tiles: Array<{ key: Filter; n: number | undefined; label: string; danger?: boolean }> = [
    { key: 'next', n: all?.length, label: 'Open steps' }, { key: 'overdue', n: all?.filter((i) => i.overdue).length, label: 'Overdue', danger: true }, { key: 'due_soon', n: all?.filter(soon).length, label: 'Due in 7 days' },
    { key: 'unassigned', n: all?.filter((i) => !i.owner).length, label: 'Nobody assigned' }, { key: 'blocked', n: all?.filter((i) => i.status === 'blocked').length, label: 'Blocked' },
  ];

  const list = (
    <>
      <div className="wf-tiles" role="group" aria-label="Quick filters">
        {tiles.map((tile) => (
          <button key={tile.key} type="button" className={`wf-tile${filter === tile.key ? ' wf-tile-on' : ''}${tile.danger && tile.n ? ' wf-tile-danger' : ''}`} aria-pressed={filter === tile.key} onClick={() => set({ filter: tile.key === 'next' ? undefined : tile.key })}>
            <span className="wf-tile-n">{tile.n ?? '–'}</span><span className="wf-tile-label">{tile.label}</span>
          </button>
        ))}
      </div>
      <div className="wf-filters">
        {access !== 'own' && (
          <Segmented value={scope} onChange={(value) => set({ scope: value === 'me' ? undefined : String(value) })} options={[{ value: 'me', label: 'Mine' }, { value: 'team', label: 'My team' }, ...(access === 'all' ? [{ value: 'all', label: 'Everyone' }] : [])]} />
        )}
        <Select className="wf-filter" value={filter} onChange={(value) => set({ filter: value === 'next' ? undefined : value })} options={FILTERS.map((f) => ({ value: f.value, label: f.label, title: f.hint }))} aria-label="Which steps" />
        {objects.length > 1 && <Select className="wf-filter" allowClear placeholder="Any kind of record" value={object} onChange={(value) => set({ object: value })} options={objects} aria-label="Kind of record" />}
        <Input className="wf-filter-search" allowClear prefix={<SearchOutlined />} placeholder="Search steps, records or people" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search workflow work" />
        <span className="ss-toolbar-spacer" />
        <Tooltip title="Reload"><Button icon={<ReloadOutlined />} aria-label="Reload" onClick={refresh} /></Tooltip>
      </div>
      <WorkList key={`${scope}-${filter}-${object ?? ''}`} scope={scope} filter={filter} object={object} search={search} canOverride={canOverride} showOwner={scope !== 'me'} />
      <Typography.Paragraph type="secondary" className="ss-gap-top">Steps whose date is <NotConfirmedTag /> are guidance only and are never counted as overdue.</Typography.Paragraph>
    </>
  );

  return (
    <div className="ss-page wf-work">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Workflow work</Typography.Title>
          <Typography.Text type="secondary">Steps from running workflows that are waiting on you or your team. Each one also has a task in Tasks.</Typography.Text>
        </div>
      </header>
      {access === 'all' ? (
        <Tabs activeKey={tab} onChange={(key) => set({ tab: key === 'list' ? undefined : key })} items={[{ key: 'list', label: 'Work list', children: list }, { key: 'team', label: 'By person (supervisors)', children: <SupervisorView canOverride={canOverride} /> }]} />
      ) : list}
    </div>
  );
}
