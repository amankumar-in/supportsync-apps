// The workflow of a case as its staff see it: what is to do now, then every phase with its steps, then the deadlines and the history.
// Precedent: the playbook of the leading service desk (open activities first, stages below, one panel per activity).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Select, Skeleton } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { count, formatDate, agencyToday, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Fold, MoreActions, Nothing, Notice, Section, Status } from '../../ui/Page';
import { Ask } from '../programs/Ask';
import { Due, History, isOpen, StepState, STATUS, useWorkflowRefresh, daysBetween } from './runtime/common';
import { StepRowActions, useStepActions, useStepMenu } from './runtime/StepActions';
import { StepDrawer } from './runtime/StepDrawer';
import type { ClockView, DefinitionDetail, PhaseView, StepStatus, StepView, Timeline, WorkflowEvent } from './types';

interface RecordWorkflows { workflows: Timeline[]; available: Array<{ definitionId: string; name: string }> }

function StartWorkflow({ available, recordId, onClose }: { available: RecordWorkflows['available']; recordId: string; onClose: () => void }) {
  const { can } = useMeta(); const [id, setId] = useState(available.length === 1 ? available[0]!.definitionId : undefined);
  const detail = useQuery({ queryKey: ['workflow', 'definition', id], queryFn: () => api<DefinitionDetail>(`/api/workflow/definitions/${id}`), enabled: can('setup.customize') && Boolean(id) }); const steps = detail.data?.published?.body.steps ?? [];
  return (
    <Ask title="Start workflow" ok="Start workflow" done="Workflow started" onClose={onClose} initial={{ definitionId: id }} run={(v) => api('/api/workflow/instances', { json: { definitionId: v.definitionId, recordId, ...(v.atStep ? { atStep: v.atStep } : {}) } })}>
      <Form.Item name="definitionId" label="Workflow" rules={[{ required: true, message: 'Workflow is required.' }]}><Select placeholder="Workflow" onChange={setId} options={available.map((a) => ({ value: a.definitionId, label: a.name }))} showSearch={searchBox(available.length)} /></Form.Item>
      {steps.length > 0 && <Form.Item name="atStep" label="Start at" extra="Earlier steps are marked as skipped."><Select allowClear placeholder="First step" options={steps.map((s) => ({ value: s.key, label: s.title }))} showSearch={searchBox(steps.length)} /></Form.Item>}
    </Ask>
  );
}

const amount = (c: ClockView) => { const unit = { calendar_days: 'calendar day', business_days: 'business day', working_days: 'working day', hours: 'hour', weeks: 'week', months: 'month', attempts: 'attempt' }[c.unit]; return c.amount === null ? 'Not known' : c.unit === 'attempts' ? count(c.amount, unit) : `${count(c.amount, unit)} ${c.direction}`; };
/** How long is left of a deadline that counts in hours: its time matters, not only its day (TASK-137, 180). */
const hoursLeft = (at: string) => { const hours = Math.round((Date.parse(at) - Date.now()) / 3_600_000); return hours < 0 ? `${count(-hours, 'hour')} ago` : hours === 0 ? 'Within the hour' : `In ${count(hours, 'hour')}`; };
/** A running deadline says nothing extra. Another organization's deadline that passed is not one the agency missed. */
function ClockStanding({ clock }: { clock: ClockView }) {
  if (clock.state === 'met') return <Status tone="good">Met</Status>;
  if (clock.state === 'missed') return (clock.party ?? 'agency') === 'agency' ? <Status tone="bad">Missed</Status> : <Status tone="warn">Passed</Status>;
  if (clock.state === 'at_risk') return <Status tone="warn">At risk</Status>;
  return clock.state === 'stopped' ? <Status tone="none">Stopped</Status> : null;
}
const timeLeft = (date: string) => { const days = daysBetween(agencyToday(), date); return days < 0 ? `${count(-days, 'day')} ago` : days === 0 ? 'Today' : `In ${count(days, 'day')}`; };
const KEPT_BY: Record<string, string> = { agency: 'Agency', plan: 'Health plan', state: 'State' };
const phaseState = (p: PhaseView) => (p.mode === 'ongoing' ? `${count(p.counts.total, 'standing step')}` : p.status === 'done' ? 'Done' : p.status === 'active' ? <>{p.counts.open ? `${p.counts.open} open, ` : ''}{p.counts.done} of {p.counts.total} done{p.counts.overdue > 0 && <> <Status tone="bad">{p.counts.overdue} overdue</Status></>}</> : p.mode === 'repeatable' ? 'Starts when needed' : 'Not started');

/** Says once that the fold it stands in was opened, so its content is loaded only then. */
function Loaded({ onShow }: { onShow: () => void }) { useEffect(onShow, []); return null; } // eslint-disable-line react-hooks/exhaustive-deps

function TimelineView({ timeline, object, onStart, picker }: { timeline: Timeline; object: string; onStart?: () => void; picker: React.ReactNode }) {
  const { can, meta } = useMeta(); const { message, modal } = App.useApp(); const refresh = useWorkflowRefresh(); const navigate = useNavigate(); const actions = useStepActions();
  const [openStep, setOpenStep] = useState<string | null>(null); const [search, setSearch] = useState(''); const [status, setStatus] = useState<StepStatus | undefined>(); const [mine, setMine] = useState(false); const [stopping, setStopping] = useState(false); const [seen, setSeen] = useState(false);
  const inst = timeline.instance; const active = inst.status === 'active'; const canEdit = can(`${object}.edit`) && active; const menuOf = useStepMenu(actions, canEdit, timeline.canOverride);
  const all = useMemo(() => timeline.phases.flatMap((p) => p.steps), [timeline]); const titles = useMemo(() => new Map(all.map((s) => [s.key, s.title])), [all]);
  const history = useQuery({ queryKey: ['workflow', 'events', inst.id], queryFn: () => api<{ events: WorkflowEvent[] }>(`/api/workflow/instances/${inst.id}/events?limit=500`), enabled: seen });
  const others = timeline.current.some((s) => s.owner?.id !== meta.user.id) && timeline.current.some((s) => s.owner?.id === meta.user.id);
  const when = (s: StepView) => s.dueDate ?? s.target?.date ?? '9999'; const todo = timeline.current.filter((s) => !mine || s.owner?.id === meta.user.id).sort((a, b) => when(a).localeCompare(when(b)));
  const term = search.trim().toLowerCase(); const found = term || status ? all.filter((s) => (!status || s.status === status) && (!term || [s.title, s.roleLabel, s.owner?.name].some((x) => x?.toLowerCase().includes(term)))) : null;

  const steps = (rows: StepView[], phase: boolean, empty: string) => <DataTable<StepView> opens={{ run: (s) => setOpenStep(s.id) }} rowKey="id" dataSource={rows} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} cards={['Status', 'Date', 'Responsible']} locale={{ emptyText: <Nothing title={empty} /> }} columns={[
    { title: 'Step', key: 'title', width: '34%', render: (_, s) => <><b>{s.title}</b>{phase && s.phaseTitle && <div className="l-quiet l-plain">{s.phaseTitle}</div>}</> },
    { title: 'Responsible', key: 'who', width: '18%', render: (_, s) => s.owner?.name ?? s.roleLabel ?? <span className="l-quiet l-plain">{s.laneType === 'agency' ? 'No one' : s.laneName}</span> },
    { title: 'Status', key: 'status', width: 120, render: (_, s) => (s.informational ? <span className="l-quiet l-plain">Informational only</span> : <><StepState status={s.status} />{s.outcome && ` ${s.outcome}`}</>) },
    { title: 'Date', key: 'due', render: (_, s) => (isOpen(s) || s.dueDate ? <Due step={s} /> : <span className="l-quiet l-plain">{s.completedAt ? formatDate(s.completedAt) : 'None'}</span>) },
    { title: '', key: 'actions', align: 'end', className: 'ss-cell-actions', render: (_, s) => <StepRowActions step={s} menu={menuOf(s)} canEdit={canEdit} onOpen={() => setOpenStep(s.id)} /> },
  ]} />;
  const startPhase = (p: PhaseView) => modal.confirm({ title: `Start “${p.title}”?`, content: 'Its first steps become ready, with people and tasks.', okText: 'Start phase', onOk: async () => {
    try { await api(`/api/workflow/instances/${inst.id}/phases/${p.key}/start`, { json: {} }); void message.success('Phase started'); refresh(); } catch (e) { void message.error(e instanceof Error ? e.message : 'The phase could not be started. Try again.'); }
  } });

  return (
    <div className="wf-tab">
      <Notice of={[inst.status === 'cancelled' && { tone: 'info', title: 'This workflow was stopped', why: inst.cancelledReason }]} />
      <header className="wf-top l-top l-flex l-g16 l-between">
        <div>{picker ?? <b>{inst.definitionName}</b>}{inst.status === 'completed' && <Status tone="good">Completed</Status>}
          <p>Version {inst.version}, started {formatDate(inst.startedAt)}{inst.newerVersionAvailable && active && can('setup.customize') && <>. <Link to={`/setup/workflows/${inst.definitionId}?tab=cases`}>Move to version {inst.latestVersion}</Link></>}</p></div>
        <MoreActions items={[
          ...(onStart ? [{ key: 'start', label: 'Start another workflow', onClick: onStart }] : []),
          ...(can('setup.customize') ? [{ key: 'setup', label: 'Edit this workflow', onClick: () => void navigate(`/setup/workflows/${inst.definitionId}`) }] : []),
          ...(canEdit && timeline.canOverride ? [{ key: 'stop', label: 'Stop workflow', danger: true, onClick: () => setStopping(true) }] : []),
        ]} />
      </header>
      {active && <Section title="To do" count={todo.length} extra={others && <Checkbox checked={mine} onChange={(e) => setMine(e.target.checked)}>My steps</Checkbox>}>{steps(todo, true, 'Nothing to do now')}</Section>}
      <Section title="Phases" extra={<div className="wf-find l-flex l-g8">
        <Input allowClear prefix={<Icon name="search" />} placeholder="Search steps" aria-label="Search steps" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select<StepStatus> allowClear placeholder="Status" aria-label="Status" value={status} onChange={setStatus} options={(Object.keys(STATUS) as StepStatus[]).map((value) => ({ value, label: STATUS[value].label }))} />
      </div>}>
        {found ? steps(found, true, 'No steps') : <div className="pg-folds wf-stages">{timeline.phases.map((p) => <Fold key={`${p.key}:${p.run}`} title={`${p.n}. ${p.title}`} summary={phaseState(p)}>
          {(p.summary || (p.canStart && canEdit)) && <div className="wf-stage-about l-top l-flex l-g16 l-between">{p.summary && <p>{p.summary}</p>}{p.canStart && canEdit && <Button onClick={() => startPhase(p)}>Start phase</Button>}</div>}
          {steps(p.steps, false, 'No steps')}
        </Fold>)}</div>}
      </Section>
      <div className="pg-folds">
        {timeline.clocks.length > 0 && <Fold title="Deadlines" summary={count(timeline.clocks.length, 'rule')}>
          <DataTable<ClockView> rowKey="key" dataSource={timeline.clocks} pagination={false} cards={['Date', 'Length']} opens={{ run: (c) => { const s = all.find((x) => x.key === c.step); if (s) setOpenStep(s.id); }, when: (c) => all.some((x) => x.key === c.step) }} columns={[
            { title: 'Deadline', key: 'name', width: '42%', render: (_, c) => <><b>{c.name}</b>{c.text && c.text !== c.name && <div className="l-quiet l-plain">{c.text}</div>}</> },
            { title: 'Length', key: 'amount', render: (_, c) => amount(c) },
            { title: 'Counted from', key: 'from', render: (_, c) => c.from ?? '' },
            { title: 'Based on', key: 'rests', render: (_, c) => c.sourceWords ?? '' },
            { title: 'Responsible party', key: 'party', render: (_, c) => KEPT_BY[c.party ?? 'agency'] ?? 'Someone else' },
            { title: 'Date', key: 'date', render: (_, c) => (!c.confirmed || c.display === 'not_confirmed' ? <Status tone="warn">Not confirmed</Status> : c.date ? <>{c.at ? formatDateTime(c.at) : formatDate(c.date)} <span className="l-quiet l-plain">{c.state === 'met' || c.state === 'stopped' ? '' : c.at ? hoursLeft(c.at) : timeLeft(c.date)}</span> <ClockStanding clock={c} /></> : <span className="l-quiet l-plain">Not started</span>) },
          ]} />
        </Fold>}
        <Fold title="History" summary="Every step, decision and change"><Loaded onShow={() => setSeen(true)} />{history.error ? <Nothing title="The history could not be loaded" action={<Button onClick={() => void history.refetch()}>Try again</Button>} /> : history.data ? <History events={history.data.events} titles={titles} /> : <Skeleton active />}</Fold>
      </div>
      {actions.element}
      <StepDrawer key={openStep ?? 'none'} stepId={openStep} onClose={() => setOpenStep(null)} actions={actions} canEdit={canEdit} />
      {stopping && <Ask title="Stop workflow" ok="Stop workflow" done="Workflow stopped" danger onClose={() => setStopping(false)} run={(v) => api(`/api/workflow/instances/${inst.id}/cancel`, { json: { reason: v.reason.trim() } })}>
        <p className="wfb-say">Open steps close and their tasks are canceled. Finished work stays on the record.</p>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }, { min: 3, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>
      </Ask>}
    </div>
  );
}

export function WorkflowTab({ object, recordId }: { object: string; recordId: string }) {
  const { can } = useMeta(); const [instanceId, setInstanceId] = useState<string>(); const [starting, setStarting] = useState(false);
  const { data, error, refetch } = useQuery({ queryKey: ['workflow', 'record', object, recordId], queryFn: () => api<RecordWorkflows>(`/api/workflow/record/${object}/${recordId}`) });
  if (error) return <Nothing title="The workflow could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>}>{error instanceof Error ? error.message : undefined}</Nothing>;
  if (!data) return <Skeleton active paragraph={{ rows: 8 }} />;
  const start = data.available.length > 0 && can(`${object}.edit`) ? () => setStarting(true) : undefined; const dialog = starting && <StartWorkflow available={data.available} recordId={recordId} onClose={() => setStarting(false)} />;
  if (!data.workflows.length) return <><Nothing title="No workflow" action={start ? <Button onClick={start}>Start workflow</Button> : can('setup.customize') && <Link to="/setup/workflows">Set up workflows</Link>} />{dialog}</>;
  const sorted = [...data.workflows].sort((a, b) => Number(b.instance.status === 'active') - Number(a.instance.status === 'active') || b.instance.startedAt.localeCompare(a.instance.startedAt)); const shown = sorted.find((t) => t.instance.id === instanceId) ?? sorted[0]!;
  const picker = sorted.length > 1 && <Select className="wf-instance-picker" value={shown.instance.id} onChange={setInstanceId} aria-label="Workflow" popupMatchSelectWidth={false} options={sorted.map(({ instance: i }) => ({ value: i.id, label: `${i.definitionName}${i.status === 'active' ? '' : i.status === 'completed' ? ' (completed)' : ' (stopped)'}` }))} />;
  return <><TimelineView key={shown.instance.id} timeline={shown} object={object} onStart={start} picker={picker || null} />{dialog}</>;
}
