// The steps of a workflow in three views of the same thing: the chart, the phases side by side, and a list to search and filter.
import { Button, Input, Select, Skeleton } from 'antd';
import { lazy, Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DataTable } from '../../../platform/DataTable';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import type { StepDef } from '../types';
import { sourceWords } from './fields';
import { KIND_WORDS, ruleWords, useEditor } from './model';
import { Phases, PhasePanel, newPhase } from './Phases';
import { FilterFold } from '../../../platform/Views';

const Chart = lazy(() => import('./FlowCanvas').then((m) => ({ default: m.FlowCanvas })));
type View = 'chart' | 'phases' | 'list';
type Show = 'open' | 'deadline' | 'decision' | 'nobody' | 'auto';
const SHOW: Array<{ value: Show; label: string }> = [{ value: 'open', label: 'Not confirmed' }, { value: 'deadline', label: 'With a deadline' }, { value: 'decision', label: 'Decisions' }, { value: 'nobody', label: 'Unassigned' }, { value: 'auto', label: 'With automatic actions' }];
const fits: Record<Show, (s: StepDef) => boolean> = { open: (s) => !s.source.confirmed, deadline: (s) => Boolean(s.deadline), decision: (s) => s.kind === 'decision', nobody: (s) => !s.role && !s.informational, auto: (s) => Boolean(s.onEnter?.length || s.onComplete?.length) };

function List({ rows }: { rows: StepDef[] }) {
  const editor = useEditor(); const { body } = editor; const phases = new Map(body.phases.map((p) => [p.key, p])); const roles = new Map(body.responsibilities.map((r) => [r.key, r.label])); const titles = new Map(body.steps.map((s) => [s.key, s.title]));
  const due = (s: StepDef) => { if (!s.deadline) return <span className="l-quiet l-plain">None</span>; const clock = s.deadline.clock ? body.clocks.find((c) => c.key === s.deadline!.clock) : undefined; const open = clock ? !clock.confirmed : s.deadline.confirmed === false; return <>{clock?.name ?? ruleWords(s.deadline, editor)}{open && <> <Status tone="warn">Not confirmed</Status></>}</>; };
  return (
    <DataTable<StepDef> opens={{ run: (r) => editor.openStep(r.key) }} rowKey="key" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} cards={['who', 'due']} locale={{ emptyText: <Nothing title={body.steps.length ? 'No steps found' : 'No steps'} /> }} columns={[
      { title: 'Step', key: 'title', width: '26%', render: (_, s) => <b>{s.title}</b> },
      { title: 'Phase', key: 'phase', width: '20%', render: (_, s) => { const p = phases.get(s.phase); return p ? `${p.n}. ${p.title}` : <Status tone="bad">No phase</Status>; } },
      { title: 'Type', key: 'kind', width: 110, render: (_, s) => KIND_WORDS[s.kind] },
      { title: 'Responsible', key: 'who', render: (_, s) => s.roleLabel ?? roles.get(s.role ?? '') ?? <span className="l-quiet l-plain">{s.informational ? 'Reference only' : 'Unassigned'}</span> },
      { title: 'Deadline', key: 'due', render: (_, s) => due(s) },
      { title: 'Next', key: 'next', responsive: ['xl'], render: (_, s) => (s.next.length === 1 ? titles.get(s.next[0]!.to) ?? 'A step that no longer exists' : s.next.length ? `${s.next.length} ways on` : <span className="l-quiet l-plain">{s.ends === 'instance' ? 'The workflow ends' : s.ends === 'phase' ? 'The phase ends' : 'Nothing'}</span>) },
      { title: 'Source', key: 'source', render: (_, s) => <>{sourceWords(s.source.labels)}{!s.source.confirmed && <> <Status tone="warn">Not confirmed</Status></>}</> },
    ]} />
  );
}

export function Steps() {
  const editor = useEditor(); const { body, readOnly } = editor; const [params, setParams] = useSearchParams(); const phone = useSize() === 'phone';
  const sorted = useMemo(() => [...body.phases].sort((a, b) => a.n - b.n), [body.phases]); const asked = params.get('view'); const view: View = asked === 'chart' || asked === 'phases' || asked === 'list' ? asked : phone ? 'list' : 'chart';
  const put = (key: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(key, v); else n.delete(key); return n; }, { replace: true });
  const [search, setSearch] = useState(''); const [lane, setLane] = useState<string>(); const [show, setShow] = useState<Show>(); const [adding, setAdding] = useState(false);
  // A long workflow opens at its first phase in the chart: all of it at once is too small to read.
  const chosen = params.get('phase'); const known = sorted.some((p) => p.key === chosen); const phase = known ? chosen! : view === 'chart' && chosen !== 'all' && body.steps.length > 60 ? sorted[0]?.key ?? '' : '';
  const at = sorted.findIndex((p) => p.key === phase); const term = search.trim().toLowerCase(); const roles = useMemo(() => new Map(body.responsibilities.map((r) => [r.key, r.label])), [body.responsibilities]);
  // The chart is laid out again only when the words searched for change.
  const dimmer = useMemo(() => (term ? (s: StepDef) => `${s.title} ${s.description} ${s.roleLabel ?? roles.get(s.role ?? '') ?? ''}`.toLowerCase().includes(term) : null), [term, roles]);
  const found = (s: StepDef) => (!dimmer || dimmer(s)) && (!lane || s.lane === lane) && (!show || fits[show](s));
  const rows = body.steps.filter((s) => (!phase || s.phase === phase) && found(s)); const filtered = Boolean(term || lane || show);
  return (
    <>
      <div className="ss-list-toolbar">
        <div className="wfb-view"><Choose<View> label="View" value={view} onChange={(v) => put('view', v)} options={[{ value: 'chart', label: 'Chart' }, { value: 'phases', label: 'Phases' }, { value: 'list', label: 'List' }]} /></div>
        <Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search steps" aria-label="Search steps" value={search} onChange={(e) => setSearch(e.target.value)} />
        <FilterFold active={[view !== 'phases' && phase, view === 'list' && lane, view === 'list' && show].filter(Boolean).length}>
        {view !== 'phases' && <Select className="wfb-filter" aria-label="Phase" value={phase || 'all'} onChange={(v: string) => put('phase', v)} options={[{ value: 'all', label: 'All phases' }, ...sorted.map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }))]} showSearch={searchBox(sorted.length + 1)} />}
        {view === 'chart' && at >= 0 && <span className="l-iflex l-g4"><Button icon={<Icon name="left" />} aria-label="Phase before" disabled={at === 0} onClick={() => put('phase', sorted[at - 1]!.key)} /><Button icon={<Icon name="right" />} aria-label="Phase after" disabled={at === sorted.length - 1} onClick={() => put('phase', sorted[at + 1]!.key)} /></span>}
        {view === 'list' && <Select allowClear className="wfb-filter-sm" placeholder="Lane" aria-label="Lane" value={lane} onChange={setLane} options={body.lanes.map((l) => ({ value: l.key, label: l.name }))} showSearch={searchBox(body.lanes.length)} />}
        {view === 'list' && <Select<Show> allowClear className="wfb-filter-sm" placeholder="Show only" aria-label="Show only" value={show} onChange={setShow} options={SHOW} />}
        </FilterFold>
        <span className="ss-toolbar-spacer" />
        {!readOnly && view === 'phases' && <Button icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add phase</Button>}
        {!readOnly && view !== 'phases' && <Button icon={<Icon name="plus" />} onClick={() => editor.newStep({ phase: phase || sorted[0]?.key || '' })}>Add step</Button>}
      </div>
      {view === 'chart' ? <Suspense fallback={<Skeleton active />}><Chart phase={phase || null} found={dimmer} onPhase={(key) => put('phase', key)} /></Suspense>
        : view === 'phases' ? <Phases found={filtered ? found : null} /> : <List rows={rows} />}
      {adding && <PhasePanel phase={newPhase(body)} onClose={() => setAdding(false)} />}
    </>
  );
}
