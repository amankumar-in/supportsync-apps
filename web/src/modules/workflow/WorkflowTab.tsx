// The "Workflow" tab on a record (an episode or a referral): where the case is, what is due, who owns it and where each rule comes from.
import { DownOutlined, PlayCircleOutlined, ReloadOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Dropdown, Empty, Form, Grid, Input, Modal, Progress, Result, Segmented, Select, Skeleton, Table, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { amountText, DueCell, KIND_LABEL, NotConfirmedTag, PARTY_TEXT, SourceChips, STATUS, StatusTag, countdown, useWorkflowRefresh } from './runtime/common';
import { StepButtons, useStepActions, type StepActionsApi } from './runtime/StepActions';
import { EventList, StepDrawer } from './runtime/StepDrawer';
import type { DatedItem, DefinitionDetail, PhaseView, StepStatus, StepView, Timeline, WorkflowEvent } from './types';

interface RecordWorkflows { workflows: Timeline[]; available: Array<{ definitionId: string; name: string }> }
type View = 'now' | 'steps' | 'deadlines' | 'history' | 'about';

function StartWorkflow({ open, available, recordId, onClose }: { open: boolean; available: RecordWorkflows['available']; recordId: string; onClose: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useWorkflowRefresh();
  const [definitionId, setDefinitionId] = useState<string | undefined>(available[0]?.definitionId);
  const [atStep, setAtStep] = useState<string>();
  const [busy, setBusy] = useState(false);
  const builder = can('setup.customize');
  const detail = useQuery({ queryKey: ['workflow', 'definition', definitionId], queryFn: () => api<DefinitionDetail>(`/api/workflow/definitions/${definitionId}`), enabled: open && builder && Boolean(definitionId) });
  const steps = detail.data?.published?.body.steps ?? [];
  const start = async () => {
    if (!definitionId) return;
    setBusy(true);
    try {
      await api('/api/workflow/instances', { json: { definitionId, recordId, ...(atStep ? { atStep } : {}) } });
      message.success('Workflow started');
      refresh();
      onClose();
    } catch (error) { message.error(error instanceof Error ? error.message : 'Could not start the workflow.'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Start a workflow" onCancel={onClose} onOk={() => void start()} okText="Start" okButtonProps={{ disabled: !definitionId }} confirmLoading={busy} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="Workflow">
          <Select value={definitionId} onChange={(value) => { setDefinitionId(value); setAtStep(undefined); }} options={available.map((a) => ({ value: a.definitionId, label: a.name }))} placeholder="Choose a workflow" />
        </Form.Item>
        {builder && steps.length > 0 && (
          <Form.Item label="Start part-way through (optional)" extra="For a case that is already under way. Earlier steps are marked as skipped. Leave empty to let the workflow work out where the case is.">
            <Select allowClear showSearch={{ optionFilterProp: 'label' }} value={atStep} onChange={setAtStep} placeholder="From the beginning" options={steps.map((s) => ({ value: s.key, label: s.title }))} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

function StepCard({ step, timeline, actions, canEdit, onOpen, phaseTitle }: { step: StepView; timeline: Timeline; actions: StepActionsApi; canEdit: boolean; onOpen: (id: string) => void; phaseTitle?: string }) {
  const notConfirmed = !step.confirmed || step.deadline?.display === 'not_confirmed';
  const decision = step.kind === 'decision';
  return (
    <article className={`wf-step-card${step.overdue ? ' wf-step-card-overdue' : ''}${decision ? ' wf-step-card-decision' : ''}`}>
      <div className="wf-step-card-top">
        {decision && <span className="wf-question-mark" aria-hidden>?</span>}
        <div className="wf-step-card-main">
          {decision && <Typography.Text type="secondary" className="wf-eyebrow">A decision is needed</Typography.Text>}
          <button type="button" className="wf-link-button wf-step-title" onClick={() => onOpen(step.id)}>{step.title}</button>
          <div className="wf-step-card-meta">
            <StatusTag status={step.status} />
            {!decision && step.kind !== 'action' && <Tag>{KIND_LABEL[step.kind] ?? step.kind}</Tag>}
            {step.routine && <Tag>Routine</Tag>}
            <SourceChips labels={step.labels} definitions={timeline.labelDefinitions} />
            {notConfirmed && <NotConfirmedTag />}
          </div>
        </div>
      </div>
      <dl className="wf-step-facts">
        <div><dt>Owner</dt><dd>{step.owner?.name ?? <span className="ss-empty">Nobody yet</span>}{step.roleLabel && <Typography.Text type="secondary"> · {step.roleLabel}</Typography.Text>}</dd></div>
        <div><dt>Due</dt><dd><DueCell dueDate={step.dueDate} daysLeft={step.daysLeft} overdue={step.overdue} deadline={step.deadline} /></dd></div>
        {phaseTitle && <div><dt>Phase</dt><dd>{phaseTitle}</dd></div>}
      </dl>
      {step.blockedReason && <Alert type="error" showIcon title={step.blockedReason} className="wf-step-note" />}
      {step.waitingFor && <Typography.Paragraph type="secondary" className="wf-step-note">Waiting for: {step.waitingFor}</Typography.Paragraph>}
      {step.skipReason && <Typography.Paragraph type="secondary" className="wf-step-note">Skipped: {step.skipReason}</Typography.Paragraph>}
      <StepButtons step={step} actions={actions} canEdit={canEdit} canOverride={timeline.canOverride} onDetails={() => onOpen(step.id)} />
    </article>
  );
}

function DatedList({ items, onOpen, definitions, empty }: { items: DatedItem[]; onOpen: (id: string) => void; definitions: Timeline['labelDefinitions']; empty: string }) {
  if (!items.length) return <Typography.Text type="secondary">{empty}</Typography.Text>;
  return (
    <ul className="wf-dated">
      {items.map((item) => {
        const left = item.confirmed ? countdown(item.daysLeft, item.overdue) : null;
        return (
          <li key={`${item.stepId}-${item.date}`} className="wf-dated-row">
            <span className="wf-dated-date">{item.confirmed ? (item.date ? formatDate(item.date) : '—') : <NotConfirmedTag />}</span>
            <span className="wf-dated-main">
              <button type="button" className="wf-link-button" onClick={() => onOpen(item.stepId)}>{item.title}</button>
              <span className="wf-dated-sub">
                {left && <Tag color={left.tone === 'danger' ? 'error' : left.tone === 'warning' ? 'warning' : undefined} variant="filled">{left.text}</Tag>}
                <SourceChips labels={[item.label]} definitions={definitions} />
                {item.party && item.party !== 'agency' && <Tag>{PARTY_TEXT[item.party] ?? item.party}</Tag>}
                {!item.confirmed && item.date && <Typography.Text type="secondary">Suggested date {formatDate(item.date)}. Not a deadline.</Typography.Text>}
                {item.owner && <Typography.Text type="secondary">{item.owner.name}</Typography.Text>}
              </span>
              {item.text && <Typography.Text type="secondary" className="wf-dated-text">{item.text}</Typography.Text>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function PhaseStrip({ phases, selected, onSelect }: { phases: PhaseView[]; selected: string | null; onSelect: (key: string | null) => void }) {
  const strip = useRef<HTMLOListElement>(null);
  // Bring the phase the case is in into view; the strip scrolls sideways when there are many phases.
  useEffect(() => {
    const list = strip.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="step"]')?.parentElement;
    if (list && current) list.scrollLeft = Math.max(0, current.offsetLeft - list.offsetLeft - (list.clientWidth - current.clientWidth) / 2);
  }, []);
  return (
    <ol className="wf-phases" aria-label="Phases of this workflow" ref={strip}>
      {phases.map((phase) => {
        const state = phase.mode === 'ongoing' ? 'routine' : phase.status;
        return (
          <li key={phase.key}>
            <button
              type="button" className={`wf-phase wf-phase-${state}${selected === phase.key ? ' wf-phase-selected' : ''}`} aria-pressed={selected === phase.key} aria-current={phase.status === 'active' ? 'step' : undefined}
              onClick={() => onSelect(selected === phase.key ? null : phase.key)}
            >
              <span className="wf-phase-n">{phase.n}</span>
              <span className="wf-phase-title">{phase.title}</span>
              <span className="wf-phase-foot">
                {phase.mode === 'ongoing' ? <span className="wf-phase-note">Standing routine</span> : (
                  <>
                    <Progress percent={phase.percent ?? 0} size="small" showInfo={false} status={phase.counts.overdue ? 'exception' : phase.status === 'done' ? 'success' : 'normal'} aria-label={`${phase.percent ?? 0} percent complete`} />
                    <span className="wf-phase-note">{phase.status === 'done' ? 'Done' : phase.status === 'active' ? `${phase.percent ?? 0}% · now` : phase.mode === 'repeatable' ? 'Starts when needed' : 'Not started'}</span>
                  </>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function TimelineView({ timeline, object, recordId, available, picker }: { timeline: Timeline; object: string; recordId: string; available: RecordWorkflows['available']; picker: React.ReactNode }) {
  const { can, meta } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useWorkflowRefresh();
  const screens = Grid.useBreakpoint();
  const canEdit = can(`${object}.edit`);
  const actions = useStepActions(timeline.canOverride);
  const [view, setView] = useState<View>('now');
  const [phaseKey, setPhaseKey] = useState<string | null>(null);
  const [openStep, setOpenStep] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [lane, setLane] = useState<string>();
  const [statuses, setStatuses] = useState<StepStatus[]>([]);
  const [mineOnly, setMineOnly] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [historyLimit, setHistoryLimit] = useState(100);
  const inst = timeline.instance;
  const active = inst.status === 'active';

  const allSteps = useMemo(() => timeline.phases.flatMap((p) => p.steps), [timeline]);
  const titles = useMemo(() => new Map(allSteps.map((s) => [s.key, s.title])), [allSteps]);
  const phaseOf = useMemo(() => new Map(timeline.phases.map((p) => [p.key, p])), [timeline]);
  const phase = phaseKey ? phaseOf.get(phaseKey) : undefined;
  const currentPhase = timeline.phases.find((p) => p.status === 'active' && p.mode !== 'ongoing');
  const doneCount = allSteps.filter((s) => s.status === 'done' || s.status === 'skipped').length;

  const history = useQuery({ queryKey: ['workflow', 'events', inst.id, historyLimit], queryFn: () => api<{ events: WorkflowEvent[] }>(`/api/workflow/instances/${inst.id}/events?limit=${historyLimit}`), enabled: view === 'history' });

  const term = search.trim().toLowerCase();
  const filtered = allSteps.filter((s) =>
    (!phaseKey || s.phase === phaseKey) && (!lane || s.lane === lane) && (!statuses.length || statuses.includes(s.status)) && (!mineOnly || s.owner?.id === meta.user.id)
    && (!term || s.title.toLowerCase().includes(term) || (s.roleLabel ?? '').toLowerCase().includes(term) || (s.owner?.name ?? '').toLowerCase().includes(term)));

  const startPhase = (p: PhaseView) => modal.confirm({
    title: `Start “${p.title}”?`, content: 'Its first steps become ready and get owners and tasks.', okText: 'Start phase',
    onOk: async () => {
      try { await api(`/api/workflow/instances/${inst.id}/phases/${p.key}/start`, { json: {} }); message.success('Phase started'); refresh(); }
      catch (error) { message.error(error instanceof Error ? error.message : 'Could not start the phase.'); }
    },
  });
  const cancel = async () => {
    try {
      await api(`/api/workflow/instances/${inst.id}/cancel`, { json: { reason: cancelReason.trim() } });
      message.success('Workflow stopped'); setCancelOpen(false); setCancelReason(''); refresh();
    } catch (error) { message.error(error instanceof Error ? error.message : 'Could not stop the workflow.'); }
  };
  const selectPhase = (key: string | null) => { setPhaseKey(key); if (key) setView('steps'); };

  const menu = [
    ...(available.length && canEdit ? [{ key: 'start', icon: <PlayCircleOutlined />, label: 'Start another workflow', onClick: () => setStartOpen(true) }] : []),
    ...(can('setup.customize') ? [{ key: 'builder', label: <Link to={`/setup/workflows/${inst.definitionId}`}>Open this workflow in Setup</Link> }] : []),
    ...(active && timeline.canOverride && canEdit ? [{ type: 'divider' as const }, { key: 'cancel', icon: <StopOutlined />, danger: true, label: 'Stop this workflow', onClick: () => setCancelOpen(true) }] : []),
  ];

  const stepTable = (
    <Table<StepView>
      rowKey="id" size="small" dataSource={filtered} scroll={{ x: 'max-content' }}
      pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false, showTotal: (total) => `${total} steps` }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No steps match your search or filters" /> }}
      rowClassName={(s) => (s.status === 'not_started' ? 'wf-row-muted' : s.overdue ? 'wf-row-overdue' : '')}
      columns={[
        {
          title: 'Step', key: 'title', width: 380,
          render: (_, s) => (
            <div className="wf-cell-step">
              <button type="button" className="wf-link-button" onClick={() => setOpenStep(s.id)}>{s.kind === 'decision' ? `Decide: ${s.title}` : s.title}</button>
              <span className="wf-cell-sub">
                {!phaseKey && <Typography.Text type="secondary">Phase {phaseOf.get(s.phase)?.n}</Typography.Text>}
                {s.routine && <Tag>Routine</Tag>}
                <SourceChips labels={s.labels} definitions={timeline.labelDefinitions} />
                {!s.confirmed && <NotConfirmedTag />}
              </span>
            </div>
          ),
        },
        { title: 'Who', key: 'who', width: 200, render: (_, s) => <>{s.owner?.name ?? s.roleLabel ?? <span className="ss-empty">—</span>}{s.owner && s.roleLabel && <div><Typography.Text type="secondary">{s.roleLabel}</Typography.Text></div>}{!s.owner && <div><Typography.Text type="secondary">{s.laneName}</Typography.Text></div>}</> },
        { title: 'Status', key: 'status', width: 120, render: (_, s) => <><StatusTag status={s.status} />{s.outcome && <div><Typography.Text type="secondary">{s.outcome}</Typography.Text></div>}</> },
        { title: 'Due', key: 'due', width: 220, render: (_, s) => (['done', 'skipped'].includes(s.status) ? (s.completedAt ? <Typography.Text type="secondary">{formatDate(s.completedAt)}</Typography.Text> : <span className="ss-empty">—</span>) : s.dueDate || s.deadline ? <DueCell compact dueDate={s.dueDate} daysLeft={s.daysLeft} overdue={s.overdue} deadline={s.deadline} /> : <span className="ss-empty">—</span>) },
        { title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_, s) => (s.routine || s.informational ? null : <StepButtons size="small" step={s} actions={actions} canEdit={canEdit && active} canOverride={timeline.canOverride} />) },
      ]}
    />
  );

  return (
    <div className="wf-tab">
      <header className="wf-head">
        <Progress type="circle" size={64} percent={inst.percent} status={inst.status === 'cancelled' ? 'exception' : inst.status === 'completed' ? 'success' : 'normal'} aria-label={`${inst.percent} percent complete`} />
        <div className="wf-head-main">
          <div className="wf-head-title">
            {picker ?? <Typography.Title level={5} className="wf-title">{inst.definitionName}</Typography.Title>}
            <Tag>Version {inst.version}</Tag>
            {inst.status === 'completed' && <Tag color="success">Finished</Tag>}
            {inst.status === 'cancelled' && <Tag color="error">Stopped</Tag>}
          </div>
          <Typography.Text type="secondary">
            {currentPhase ? `Phase ${currentPhase.n} of ${timeline.phases.length}: ${currentPhase.title}. ` : ''}{doneCount} of {allSteps.length} steps finished. Started {formatDate(inst.startedAt)}.
            {inst.memberId && object !== 'member' && <> <Link to={`/o/member/${inst.memberId}`}>Open the member</Link></>}
          </Typography.Text>
        </div>
        <div className="wf-head-actions">
          <Tooltip title="Reload"><Button icon={<ReloadOutlined />} aria-label="Reload the workflow" onClick={refresh} /></Tooltip>
          {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}><Button aria-label="More workflow actions">More <DownOutlined /></Button></Dropdown>}
        </div>
      </header>

      {inst.status === 'cancelled' && <Alert type="error" showIcon className="ss-gap-bottom" title="This workflow was stopped" description={inst.cancelledReason ?? undefined} />}
      {inst.newerVersionAvailable && (
        <Alert
          type="info" showIcon className="ss-gap-bottom" title={`A newer version (${inst.latestVersion}) of this workflow has been published`}
          description={<>This case stays on version {inst.version} until an administrator applies the new one. {can('setup.customize') && <Link to={`/setup/workflows/${inst.definitionId}`}>Review and apply it in Setup</Link>}</>}
        />
      )}
      {timeline.overdue.length > 0 && <Alert type="error" showIcon className="ss-gap-bottom" title={`${timeline.overdue.length} ${timeline.overdue.length === 1 ? 'step is' : 'steps are'} overdue`} description={timeline.overdue.map((s) => s.title).slice(0, 3).join(' · ')} action={<Button size="small" onClick={() => setView('now')}>Show</Button>} />}

      <PhaseStrip phases={timeline.phases} selected={phaseKey} onSelect={selectPhase} />
      {phase && (
        <div className="wf-phase-panel">
          <div className="wf-phase-panel-head">
            <Typography.Text strong>Phase {phase.n}: {phase.title}</Typography.Text>
            <Tag>{phase.mode === 'ongoing' ? 'Standing routine' : phase.mode === 'repeatable' ? 'Can run more than once' : 'Runs once'}</Tag>
            {phase.run > 1 && <Tag>Round {phase.run}</Tag>}
            <span className="ss-toolbar-spacer" />
            {phase.canStart && canEdit && active && <Button size="small" type="primary" icon={<PlayCircleOutlined />} onClick={() => startPhase(phase)}>Start this phase</Button>}
            <Button size="small" type="link" onClick={() => setPhaseKey(null)}>Show all phases</Button>
          </div>
          {phase.summary && <Typography.Paragraph type="secondary" className="wf-phase-summary" ellipsis={{ rows: 2, expandable: 'collapsible' }}>{phase.summary}</Typography.Paragraph>}
          <Typography.Text type="secondary">{phase.mode === 'ongoing' ? `${phase.counts.total} routine steps. They are listed for reference and are not ticked off.` : `${phase.counts.done} done, ${phase.counts.skipped} skipped, ${phase.counts.open} open${phase.counts.overdue ? `, ${phase.counts.overdue} overdue` : ''} of ${phase.counts.total}.`}</Typography.Text>
        </div>
      )}

      <Segmented
        className="wf-views" value={view} onChange={(value) => setView(value as View)}
        options={[{ value: 'now', label: `Now${timeline.current.length ? ` (${timeline.current.length})` : ''}` }, { value: 'steps', label: 'All steps' }, { value: 'deadlines', label: 'Deadlines' }, { value: 'history', label: 'History' }, { value: 'about', label: 'About' }]}
      />

      {view === 'now' && (
        <div className="wf-now">
          <section aria-label="Steps to do now">
            <Typography.Title level={5} className="wf-section-title">To do now</Typography.Title>
            {timeline.current.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={active ? 'Nothing is waiting on a person right now.' : 'This workflow is no longer running.'} />
            ) : <div className="wf-step-cards">{timeline.current.map((s) => <StepCard key={s.id} step={s} timeline={timeline} actions={actions} canEdit={canEdit && active} onOpen={setOpenStep} phaseTitle={`${phaseOf.get(s.phase)?.n}. ${phaseOf.get(s.phase)?.title}`} />)}</div>}
          </section>
          <div className="wf-now-side">
            {timeline.overdue.length > 0 && (
              <Card size="small" title="Overdue" className="wf-side-card wf-side-card-danger">
                <ul className="wf-dated">{timeline.overdue.map((s) => (
                  <li key={s.id} className="wf-dated-row"><span className="wf-dated-main"><button type="button" className="wf-link-button" onClick={() => setOpenStep(s.id)}>{s.title}</button><span className="wf-dated-sub"><DueCell compact dueDate={s.dueDate} daysLeft={s.daysLeft} overdue={s.overdue} deadline={s.deadline} />{s.owner && <Typography.Text type="secondary">{s.owner.name}</Typography.Text>}</span></span></li>
                ))}</ul>
              </Card>
            )}
            <Card size="small" title="Coming up" className="wf-side-card"><DatedList items={timeline.upcoming} onOpen={setOpenStep} definitions={timeline.labelDefinitions} empty="No confirmed deadlines are coming up." /></Card>
            {timeline.notConfirmed.length > 0 && (
              <Card size="small" title="Dates not confirmed with the plan" className="wf-side-card">
                <Typography.Paragraph type="secondary">These are guidance only. They are never counted as late.</Typography.Paragraph>
                <DatedList items={timeline.notConfirmed} onOpen={setOpenStep} definitions={timeline.labelDefinitions} empty="" />
              </Card>
            )}
          </div>
        </div>
      )}

      {view === 'steps' && (
        <div>
          <div className="wf-filters">
            <Input className="wf-filter-search" allowClear prefix={<SearchOutlined />} placeholder="Search steps, roles or people" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search steps" />
            <Select className="wf-filter" allowClear placeholder="Any phase" value={phaseKey ?? undefined} onChange={(value) => setPhaseKey(value ?? null)} options={timeline.phases.map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }))} popupMatchSelectWidth={360} aria-label="Phase" />
            <Select className="wf-filter" allowClear placeholder="Anyone’s part" value={lane} onChange={setLane} options={timeline.lanes.map((l) => ({ value: l.key, label: l.name }))} aria-label="Whose part" />
            <Select className="wf-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder="Any status" value={statuses} onChange={setStatuses} options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))} aria-label="Status" />
            <Button type={mineOnly ? 'primary' : 'default'} ghost={mineOnly} aria-pressed={mineOnly} onClick={() => setMineOnly(!mineOnly)}>Only mine</Button>
            {(term || phaseKey || lane || statuses.length > 0 || mineOnly) && <Button type="link" onClick={() => { setSearch(''); setPhaseKey(null); setLane(undefined); setStatuses([]); setMineOnly(false); }}>Clear</Button>}
          </div>
          {screens.md ? stepTable : filtered.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No steps match your search or filters" /> : (
            <>
              <div className="wf-step-cards">{filtered.slice(0, 40).map((s) => <StepCard key={s.id} step={s} timeline={timeline} actions={actions} canEdit={canEdit && active && !s.routine && !s.informational} onOpen={setOpenStep} />)}</div>
              {filtered.length > 40 && <Typography.Paragraph type="secondary" className="ss-gap-top">Showing the first 40 of {filtered.length} steps. Search or filter to narrow the list.</Typography.Paragraph>}
            </>
          )}
        </div>
      )}

      {view === 'deadlines' && (
        <div>
          {!timeline.holidayListSetUp && <Alert type="info" showIcon className="ss-gap-bottom" title="No holiday list is set" description="Deadlines counted in business days skip weekends only until the agency adds its holidays." />}
          <Table
            rowKey="key" size="small" dataSource={timeline.clocks} pagination={false} scroll={{ x: 'max-content' }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This workflow has no deadlines" /> }}
            columns={[
              { title: 'Deadline', key: 'name', width: 320, render: (_, c) => <><Typography.Text strong>{c.name}</Typography.Text><div><Typography.Text type="secondary">{c.text}</Typography.Text></div></> },
              { title: 'Length', key: 'amount', width: 170, render: (_, c) => (c.amount === null ? <span className="ss-empty">Not a fixed number</span> : `${amountText(c.amount, c.unit)} ${c.direction}`) },
              { title: 'Source', key: 'label', width: 240, render: (_, c) => <span className="wf-chips"><SourceChips labels={[c.label]} definitions={timeline.labelDefinitions} />{(!c.confirmed || c.display === 'not_confirmed') && <NotConfirmedTag />}</span> },
              { title: 'Whose', key: 'party', width: 150, render: (_, c) => PARTY_TEXT[c.party ?? 'agency'] ?? c.party },
              { title: 'Date on this case', key: 'date', width: 160, render: (_, c) => (c.confirmed && c.date ? formatDate(c.date) : <span className="ss-empty">{c.confirmed ? 'Not running yet' : 'No date: not confirmed'}</span>) },
              { title: 'Step', key: 'step', render: (_, c) => { const s = c.step ? allSteps.find((x) => x.key === c.step) : undefined; return s ? <button type="button" className="wf-link-button" onClick={() => setOpenStep(s.id)}>{s.title}</button> : <span className="ss-empty">—</span>; } },
            ]}
          />
        </div>
      )}

      {view === 'history' && (
        history.isLoading ? <Skeleton active /> : history.error ? <Empty description={history.error instanceof Error ? history.error.message : 'Could not load the history.'}><Button onClick={() => void history.refetch()}>Try again</Button></Empty> : (
          <>
            <EventList events={history.data?.events ?? []} showStep={(key) => titles.get(key)} />
            {(history.data?.events.length ?? 0) >= historyLimit && <Button onClick={() => setHistoryLimit(1000)}>Show older entries</Button>}
          </>
        )
      )}

      {view === 'about' && (
        <div className="wf-about">
          <Typography.Title level={5} className="wf-section-title">What the labels mean</Typography.Title>
          <ul className="wf-plain-list">
            {(Array.isArray(timeline.labelDefinitions) ? timeline.labelDefinitions.map((d) => [d.key, d.description] as const) : Object.entries(timeline.labelDefinitions ?? {})).map(([key, text]) => (
              <li key={key}><SourceChips labels={[key as StepView['labels'][number]]} /> {text}</li>
            ))}
          </ul>
          {timeline.responsibilities.some((r) => r.needsSetup) && (
            <Alert type="warning" showIcon className="ss-gap-bottom" title="Some roles have nobody named yet" description={`Until people are named, this work goes to the supervisor: ${timeline.responsibilities.filter((r) => r.needsSetup).map((r) => r.label).join(', ')}.`} />
          )}
          {timeline.notes.length > 0 && (
            <>
              <Typography.Title level={5} className="wf-section-title">Notes on this workflow</Typography.Title>
              <ul className="wf-plain-list">{timeline.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
            </>
          )}
        </div>
      )}

      {actions.element}
      <StepDrawer stepId={openStep} onClose={() => setOpenStep(null)} actions={actions} canEdit={canEdit && active} definitions={timeline.labelDefinitions} />
      <StartWorkflow open={startOpen} available={available} recordId={recordId} onClose={() => setStartOpen(false)} />
      <Modal open={cancelOpen} title="Stop this workflow?" okText="Stop workflow" okButtonProps={{ danger: true, disabled: cancelReason.trim().length < 3 }} onCancel={() => setCancelOpen(false)} onOk={() => void cancel()} destroyOnHidden>
        <Typography.Paragraph>Open steps close and their tasks are cancelled. What was already done stays on the record. This is a supervisor action and is recorded with your reason.</Typography.Paragraph>
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Reason" aria-label="Reason for stopping the workflow" />
      </Modal>
    </div>
  );
}

export function WorkflowTab({ object, recordId }: { object: string; recordId: string }) {
  const { can } = useMeta();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['workflow', 'record', object, recordId], queryFn: () => api<RecordWorkflows>(`/api/workflow/record/${object}/${recordId}`) });
  const [instanceId, setInstanceId] = useState<string>();
  const [startOpen, setStartOpen] = useState(false);

  if (isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (error || !data) return <Result status="warning" title="Could not load the workflow" subTitle={error instanceof Error ? error.message : undefined} extra={<Button onClick={() => void refetch()}>Try again</Button>} />;
  if (!data.workflows.length) {
    return (
      <>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={data.available.length ? 'No workflow is running on this record yet.' : 'No workflow is set up for this kind of record yet.'}>
          {data.available.length > 0 && can(`${object}.edit`) && <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => setStartOpen(true)}>Start a workflow</Button>}
          {!data.available.length && can('setup.customize') && <Link to="/setup/workflows"><Button>Set up workflows</Button></Link>}
        </Empty>
        <StartWorkflow open={startOpen} available={data.available} recordId={recordId} onClose={() => setStartOpen(false)} />
      </>
    );
  }
  const sorted = [...data.workflows].sort((a, b) => Number(b.instance.status === 'active') - Number(a.instance.status === 'active') || b.instance.startedAt.localeCompare(a.instance.startedAt));
  const timeline = sorted.find((t) => t.instance.id === instanceId) ?? sorted[0]!;
  const picker = sorted.length > 1 ? (
    <Select
      className="wf-instance-picker" value={timeline.instance.id} onChange={setInstanceId} aria-label="Workflow" popupMatchSelectWidth={false}
      options={sorted.map((t) => ({ value: t.instance.id, label: `${t.instance.definitionName}${t.instance.status === 'active' ? '' : t.instance.status === 'completed' ? ' (finished)' : ' (stopped)'}` }))}
    />
  ) : null;
  return <TimelineView key={timeline.instance.id} timeline={timeline} object={object} recordId={recordId} available={data.available} picker={picker} />;
}
