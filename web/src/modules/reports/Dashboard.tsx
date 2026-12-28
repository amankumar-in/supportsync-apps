// A dashboard: a grid of widgets, one bar of filters that applies to every widget, auto refresh, full screen, and an edit mode with drag and resize. Used for
// the home page and /dashboards/:id. Precedent: Looker dashboards and Salesforce Lightning dashboards.
import { MoreFilters } from '../../platform/Views';
import { API_URL } from '../../config';
import { App, Button, Drawer, Grid, Select, Skeleton } from 'antd';
import type { MenuProps } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactGridLayout, { useContainerWidth } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { Link } from 'react-router';
import { api, ApiError, download } from '../../lib/api';
import { agencyToday, count, formatClock, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import { recordPath } from '../../platform/FieldValue';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Section, Status } from '../../ui/Page';
import { askAgain, useWidgetRun, type ChartType, type ReportResult, type DashboardDefinition, type DashboardFilters, type ReportDefinition, type MeasureMeta, type SavedDashboard, type WidgetAnswer, type WidgetSpec } from './api';
import { BoardSettingsDrawer, ReaderDrawer, WidgetDrawer } from './DashboardForms';
import { DashboardFilterBar } from './FilterBar';
import { formatMeasure } from './format';
import { chartPoints } from './ReportChart';
import { DashboardVersions } from './VersionHistory';
import { HowCounted } from './HowCounted';
import { QueueLink, useQueue, DrillDrawer, isChart, MissingModule, NotShownNote, ReportVisual, SummaryTable, type DrillTarget } from './ResultView';

// Each widget is a card: 16 px of its own all round, which the room of a chart leaves out.
const ROW_HEIGHT = 56; const MARGIN = 20; const GUTTER = 20;
const contentHeight = (h: number) => Math.max(60, h * ROW_HEIGHT + (h - 1) * MARGIN - 80);
type Source = { id?: string; definition?: ReportDefinition };
const sourceOf = (w: WidgetSpec): Source => (w.reportId ? { id: w.reportId } : { definition: w.definition });
/** A filter that a widget's records do not have: said under it, so that nobody reads a figure of today as one of last month. */
const scopeNote = (notApplied: string[], people?: 'provider') => [notApplied.includes('date range') ? 'As of today' : null, ...notApplied.filter((x) => x !== 'date range').map((x) => `All ${x === 'care manager' && people ? people : x}s`)].filter(Boolean).join(', ');
/** What a widget's numbers leave out, in a few words: filters that do not apply, and records this person cannot open. */
const noteOf = (r: { notApplied: string[]; partial?: true }, people?: 'provider') => [scopeNote(r.notApplied, people), r.partial ? 'Only records you can open' : ''].filter(Boolean).join(', ');

// ---------- Widgets ----------

function TasksWidget() {
  const { can, object: getObject } = useMeta(); const allowed = can('task.view') && Boolean(getObject('task')); const today = agencyToday();
  const tasks = useRecords('task', { filters: [{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 100 }, allowed);
  if (!allowed) return <p className="ss-chart-empty">Your role can’t open tasks</p>;
  if (tasks.error) return <WidgetFailed retry={() => void tasks.refetch()} />;
  if (tasks.isLoading) return <Skeleton active />;
  if (!tasks.data?.records.length) return <p className="ss-chart-empty">No open tasks</p>;
  // The same work for several members stands once, with how many; one task names its member. The soonest comes first.
  const work = new Map<string, typeof tasks.data.records>();
  for (const t of tasks.data.records) work.set(String(t.subject), [...(work.get(String(t.subject)) ?? []), t]);
  return <ul className="rp-tasks">{[...work].slice(0, 8).map(([subject, [t, ...more]]) => <li key={t!.id}>{more.length ? <Link to="/tasks">{subject}, {count(more.length + 1, t!.member_id && new Set([t, ...more].map((x) => x!.member_id)).size === more.length + 1 ? 'member' : 'task')}</Link> : <Link to={recordPath('task', t!.id)}>{subject}{t!._labels?.member_id && !subject.includes(t!._labels.member_id) ? ` · ${t!._labels.member_id}` : ''}</Link>}{t!.due_date ? (String(t!.due_date) < today ? <Status tone="bad">Overdue {formatDate(t!.due_date)}</Status> : <span>{String(t!.due_date) === today ? 'Today' : formatDate(t!.due_date)}</span>) : null}</li>)}</ul>;
}

/** A refusal of the role is no failure to load: asking again changes nothing. */
const refused = (error: unknown) => error instanceof ApiError && error.status === 403;
const WidgetFailed = ({ retry, why, final }: { retry: () => void; why?: string; final?: boolean }) => <div className="rp-failed l-grid l-g8 l-left"><p>{why ?? 'Could not load'}</p>{!final && <Button size="small" onClick={retry}>Try again</Button>}</div>;

/** What the board compares with before the reader chooses: tiles that compare by themselves do so with the period before, and the box says it. */
const startsWith = (d: DashboardDefinition) => (d.compare !== undefined ? d.compare : d.widgets.some((w) => w.compare) ? 'previous' as const : null);
const asked = (compare: 'previous' | 'year' | null | undefined) => (compare === null ? 'none' as const : compare);
interface Reading { filters: DashboardFilters; board: SavedDashboard | null; compare?: 'previous' | 'year' | null }
function useWidget(widget: WidgetSpec, { filters, board, compare }: Reading, table = false) {
  const run = useWidgetRun(widget, board, { filters, compare: asked(compare) }); const definition = run.data?.definition; const result = run.data?.result;
  const wanted: ChartType = widget.kind === 'metric' ? 'metric' : definition?.chart.type ?? 'table';
  // A list of records without groups has only its total to show in a tile.
  const type: ChartType = !table && wanted === 'table' && result && !result.rowGroups.length && !result.colGroups.length ? 'metric' : wanted;
  return { definition, run, result, type, error: run.error as Error | null };
}

/** How the figure went: the line alone, with its first and last period in words. */
function Trend({ of, measure }: { of: NonNullable<WidgetAnswer['trend']>; measure: MeasureMeta | undefined }) {
  const values = of.map((p) => p.value); const low = Math.min(...values); const span = Math.max(...values) - low || 1; const W = 120; const H = 28; const at = (v: number, i: number): [number, number] => [(i / Math.max(of.length - 1, 1)) * W, H - 3 - ((v - low) / span) * (H - 6)]; const line = values.map((v, i) => at(v, i).join(',')).join(' '); const [x, y] = at(values.at(-1)!, values.length - 1);
  return <span className="rp-trend"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={of.map((p) => `${p.label}: ${formatMeasure(p.value, measure)}`).join(', ')}><polyline points={line} /><circle cx={x} cy={y} r="2.5" /></svg><small>{of[0]!.label} to {of.at(-1)!.label}</small></span>;
}

function WidgetBody({ widget, reading, onDrill, fit }: { widget: WidgetSpec; reading: Reading; onDrill: (target: DrillTarget, source: Source) => void; /** On Home a list of bars is as tall as its bars, so no card is half empty. */ fit?: boolean }) {
  const { definition, run, result, type, error } = useWidget(widget, reading);
  if (error) return <WidgetFailed why={error.message} final={refused(error)} retry={() => void run.refetch()} />;
  if (!definition || !result) return <Skeleton active paragraph={{ rows: widget.kind === 'metric' ? 1 : 3 }} />;
  if (result.missing) return <p className="ss-chart-empty">{result.missing.message}</p>;
  // On Home one or two plain bars are said as figures, like the figures beside them: a bar alone compares nothing.
  const few = Boolean(fit) && (type === 'bar' || type === 'column') && !result.colGroups.length && result.rowGroups.length > 0 && [1, 2].includes(result.rows.filter((r) => !r.total && r.level === 1).length);
  const note = noteOf(result, reading.board?.definition.people); const target = result.totalsOnly || result.suppressed ? undefined : (t: DrillTarget) => onDrill(t, sourceOf(widget));
  return (
    <div className={`ss-widget-body${run.isFetching ? ' ss-widget-loading' : ''}`}>
      <div className={isChart(type) || type === 'gauge' || type === 'metric' ? 'ss-widget-visual' : 'ss-widget-scroll'}>
        {few ? <FewBars result={result} measure={definition.chart.measure} onDrill={target} /> : <ReportVisual result={result} definition={definition} type={type} height={(fit && (type === 'bar' || type === 'stacked_bar') ? Math.min(contentHeight(widget.h), 36 + Math.max(1, result.rows.length) * 52) : contentHeight(widget.h)) - (note ? 22 : 0)} onDrill={target} />}
        {widget.kind === 'metric' && run.data!.trend && run.data!.trend.length > 1 && <Trend of={run.data!.trend} measure={result.measures[0]} />}
      </div>
      {note && <p className="ss-widget-note">{note}</p>}
    </div>
  );
}

/** On Home a part takes the room its content needs: a figure or one or two bars a quarter, a chart a half, and one with nothing to show a line. */
function HomeSlot({ widget, reading, children }: { widget: WidgetSpec; reading: Reading; children: ReactNode }) {
  const { result, type } = useWidget(widget, reading);
  const rows = result && !result.missing ? result.rows.filter((r) => !r.total && r.level === 1).length : null;
  const charted = isChart(type);
  const bars = ['bar', 'stacked_bar', 'column', 'stacked_column'].includes(type);
  const size = widget.kind === 'metric' || type === 'metric' ? 'small' : !result ? 'big' : result.missing || (charted && rows === 0) ? 'none' : bars && rows !== null && rows <= 2 ? 'small' : 'big';
  // Charts that hold about as much stand side by side, the fullest first, so that two neighbors end together.
  const fill = size !== 'big' ? '' : !bars || (rows ?? 0) >= 5 ? ' is-full' : (rows ?? 0) === 4 ? ' is-half' : ' is-light';
  return <div className={`ss-board-slot is-${size}${fill}`}>{children}</div>;
}

/** One or two values of a chart as figures with their names; each opens its records like the bar would. */
function FewBars({ result, measure, onDrill }: { result: ReportResult; measure?: string; onDrill?: (target: DrillTarget) => void }) {
  const { points, measureIndex } = chartPoints(result, 'bar', measure); const meta = result.measures[measureIndex];
  return (
    <dl className="ss-few">
      {points.map((p) => { const shown = formatMeasure(p.y, meta); return (
        <div key={p.x}><dd>{onDrill && !result.suppressed ? <button type="button" className="ss-metric-value ss-num ss-rt-drill" aria-label={`${p.x}: ${shown}. Show the records`} onClick={() => onDrill({ rows: p.row.keys, cols: [], measure: p.measure, label: p.x })}>{shown}</button> : <span className="ss-metric-value ss-num">{shown}</span>}</dd><dt>{p.x}</dt></div>
      ); })}
    </dl>
  );
}

/** A widget opened large: the chart, the figures under it, and the way to its report. */
function LargeWidget({ widget, title, reading, onClose, onDrill }: { widget: WidgetSpec; title: ReactNode; reading: Reading; onClose: () => void; onDrill: (target: DrillTarget, source: Source) => void }) {
  const { definition, run, result: r, type, error } = useWidget(widget, reading, true); const phone = !Grid.useBreakpoint().md; const drill = r?.suppressed || r?.totalsOnly ? undefined : (t: DrillTarget) => onDrill(t, sourceOf(widget)); const note = r ? noteOf(r) : '';
  return (
    <Drawer open onClose={onClose} size={960} title={title} extra={<span className="rp-ways"><QueueLink object={definition?.object} />{widget.reportId && !reading.board?.run_as && <Link to={`/reports/${widget.reportId}`}>Open report</Link>}</span>}>
      {error ? <Nothing title="Could not load" action={<Button onClick={() => void run.refetch()}>Try again</Button>}>{error.message}</Nothing> : !r || !definition ? <Skeleton active /> : r.missing ? <MissingModule result={r} /> : (
        <>
          {/* A chart needs the width of a tablet; a phone reads the same figures as a table. */}{(!phone || r.rowGroups.length + r.colGroups.length === 0) && type !== 'table' && type !== 'pivot' && type !== 'heatmap' && <ReportVisual result={r} definition={definition} type={type} height={360} onDrill={drill} />}
          {r.rowGroups.length + r.colGroups.length > 0 && <Section title="Figures"><SummaryTable result={r} definition={definition} heat={type === 'heatmap'} onDrill={drill} /></Section>}
          <NotShownNote result={r} />{note && <p className="ss-widget-note">{note}</p>}
        </>
      )}
    </Drawer>
  );
}

/** One figure in the list a phone shows: its name, how it stands, and the records behind it one press away. */
function CountRow({ widget, title, reading, onDrill, more }: { widget: WidgetSpec; title: ReactNode; reading: Reading; onDrill: (target: DrillTarget, source: Source) => void; more: ReactNode }) {
  const { definition, run, result, error } = useWidget(widget, reading); const target = !result || result.totalsOnly || result.suppressed ? undefined : (t: DrillTarget) => onDrill(t, sourceOf(widget));
  return <li><span>{title}</span><div>{refused(error) ? <em>{(error as Error).message}</em> : error ? <Button size="small" onClick={() => void run.refetch()}>Try again</Button> : !result || !definition ? <Skeleton.Button active size="small" /> : result.missing ? <em>{result.missing.message}</em> : <ReportVisual result={result} definition={definition} type="metric" height={40} onDrill={target} />}</div>{more}</li>;
}

function WidgetTitle({ widget, reading }: { widget: WidgetSpec; reading: Reading }) {
  const run = useWidgetRun(widget, reading.board, { filters: reading.filters, compare: asked(reading.compare) }, !widget.title);
  return <>{widget.title ?? run.data?.title ?? (run.error instanceof ApiError ? run.error.details.title as string | undefined : undefined) ?? (widget.kind === 'tasks' ? 'My tasks' : widget.reportId ? 'Report' : '')}</>;
}

// ---------- The dashboard ----------

export function DashboardView({ dashboard, embedded, onChanged, back, menu, extraActions }: { dashboard: SavedDashboard; embedded?: boolean; onChanged?: () => void; back?: { to: string; label: string }; menu?: NonNullable<MenuProps['items']>; extraActions?: ReactNode }) {
  const { message, modal } = App.useApp(); const { can } = useMeta(); const client = useQueryClient(); const phone = !Grid.useBreakpoint().md; const { width, containerRef, mounted } = useContainerWidth(); const frame = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState<DashboardFilters>(dashboard.definition.filters ?? {}); const [editing, setEditing] = useState(false); const [draft, setDraft] = useState<DashboardDefinition>(dashboard.definition);
  const [adding, setAdding] = useState<{ widget: WidgetSpec | null } | null>(null); const [settings, setSettings] = useState(false); const [saving, setSaving] = useState(false); const [full, setFull] = useState(false); const [refreshed, setRefreshed] = useState(() => new Date());
  const [drill, setDrill] = useState<{ target: DrillTarget; source: Source } | null>(null); const [large, setLarge] = useState<WidgetSpec | null>(null); const [how, setHow] = useState<WidgetSpec | null>(null); const [compare, setCompare] = useState<'previous' | 'year' | null>(startsWith(dashboard.definition)); const [panel, setPanel] = useState<'versions' | 'reader' | null>(null); const queueOf = useQueue(); 
  const reading: Reading = { filters, compare, board: editing ? null : dashboard };

  useEffect(() => { setDraft(dashboard.definition); setFilters(dashboard.definition.filters ?? {}); setCompare(startsWith(dashboard.definition)); setEditing(false); }, [dashboard.id, dashboard.definition]);
  useEffect(() => { const onChange = () => setFull(document.fullscreenElement === frame.current); document.addEventListener('fullscreenchange', onChange); return () => document.removeEventListener('fullscreenchange', onChange); }, []);
  const refresh = useCallback(() => { askAgain(); void client.invalidateQueries({ queryKey: ['reports', 'run'] }); void client.invalidateQueries({ queryKey: ['records', 'task'] }); setRefreshed(new Date()); }, [client]);
  const refreshSeconds = dashboard.definition.refreshSeconds ?? (full ? 300 : null);
  useEffect(() => { if (!refreshSeconds) return undefined; const timer = setInterval(refresh, refreshSeconds * 1000); return () => clearInterval(timer); }, [refreshSeconds, refresh]);

  const definition = editing ? draft : dashboard.definition; const widgets = useMemo(() => [...definition.widgets].sort((a, b) => a.y - b.y || a.x - b.x), [definition.widgets]);
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void frame.current?.requestFullscreen?.().catch(() => void message.info('Full screen is not available in this browser.')); };
  const save = useCallback(async (patch: Record<string, unknown>) => {
    setSaving(true);
    try { await api(`/api/dashboards/${dashboard.id}`, { method: 'PATCH', json: patch }); void message.success('Dashboard saved'); await client.invalidateQueries({ queryKey: ['reports'] }); onChanged?.(); return true; }
    catch (error) { void message.error((error as Error).message); return false; } finally { setSaving(false); }
  }, [dashboard.id, client, message, onChanged]);
  const changed = JSON.stringify(draft) !== JSON.stringify(dashboard.definition) || JSON.stringify(filters) !== JSON.stringify(dashboard.definition.filters ?? {}) || compare !== startsWith(dashboard.definition);
  const stop = () => { const leave = () => { setDraft(dashboard.definition); setEditing(false); }; if (changed) void modal.confirm({ title: 'Discard changes?', content: 'Your changes to this dashboard will be lost.', okText: 'Discard changes', cancelText: 'Keep editing', okButtonProps: { danger: true }, onOk: leave }); else leave(); };
  const place = (widget: Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> & Partial<Pick<WidgetSpec, 'w' | 'h'>>) => {
    setDraft((now) => {
      const old = now.widgets.find((w) => w.id === widget.id); if (old) return { ...now, widgets: now.widgets.map((w) => (w.id === widget.id ? { ...widget, x: old.x, y: old.y, w: old.w, h: old.h } as WidgetSpec : w)) };
      const size = widget.kind === 'metric' ? { w: 3, h: 2 } : widget.kind === 'text' ? { w: 6, h: 2 } : widget.kind === 'image' ? { w: 4, h: 4 } : { w: 6, h: 5 }; return { ...now, widgets: [...now.widgets, { ...size, ...widget, x: 0, y: Math.max(0, ...now.widgets.map((w) => w.y + w.h)) } as WidgetSpec] };
    });
    setAdding(null);
  };
  const remove = (id: string) => setDraft((now) => ({ ...now, widgets: now.widgets.filter((w) => w.id !== id) }));
  const resizeBy = (id: string, dw: number, dh: number) => setDraft((now) => ({ ...now, widgets: now.widgets.map((w) => (w.id === id ? { ...w, w: Math.max(2, Math.min(12, w.w + dw)), h: Math.max(2, Math.min(12, w.h + dh)) } : w)) }));
  /** Without a mouse: swap places with the neighbor in reading order. */
  const move = (id: string, by: -1 | 1) => setDraft((now) => {
    const ordered = [...now.widgets].sort((a, b) => a.y - b.y || a.x - b.x); const index = ordered.findIndex((w) => w.id === id); const other = ordered[index + by]; if (index < 0 || !other) return now; const mine = ordered[index]!;
    return { ...now, widgets: now.widgets.map((w) => (w.id === mine.id ? { ...w, x: other.x, y: other.y } : w.id === other.id ? { ...w, x: mine.x, y: mine.y } : w)) };
  });

  const counted = (w: WidgetSpec) => w.kind === 'report' || w.kind === 'metric';
  const menuOf = (w: WidgetSpec): NonNullable<MenuProps['items']> => (editing ? [
    ...(w.kind !== 'tasks' ? [{ key: 'edit', label: 'Change', onClick: () => setAdding({ widget: w }) }] : []),
    { key: 'left', label: 'Move earlier', onClick: () => move(w.id, -1) }, { key: 'right', label: 'Move later', onClick: () => move(w.id, 1) },
    ...(phone ? [] : [{ key: 'wider', label: 'Wider', onClick: () => resizeBy(w.id, 1, 0) }, { key: 'narrower', label: 'Narrower', onClick: () => resizeBy(w.id, -1, 0) }]), { key: 'taller', label: 'Taller', onClick: () => resizeBy(w.id, 0, 1) }, { key: 'shorter', label: 'Shorter', onClick: () => resizeBy(w.id, 0, -1) },
    { type: 'divider' as const }, { key: 'remove', label: 'Remove', danger: true, onClick: () => remove(w.id) },
  ] : counted(w) ? [
    { key: 'large', label: 'Show large', onClick: () => setLarge(w) }, { key: 'how', label: 'How this is counted', onClick: () => setHow(w) },
    ...(((q) => (q ? [{ key: 'queue', label: <Link to={q.to}>{q.label}</Link> }] : []))(queueOf(w.definition?.object))), ...(w.reportId && !dashboard.run_as ? [{ key: 'open', label: <Link to={`/reports/${w.reportId}`}>Open report</Link> }] : []),
    ...(can('data.export') && !dashboard.run_as ? [{ key: 'xlsx', label: 'Download Excel', onClick: () => void download(w.reportId ? `/api/reports/${w.reportId}/export` : '/api/reports/export', { format: 'xlsx', dashboard: filters, ...(w.reportId ? {} : { definition: w.definition, name: w.title ?? 'Report' }) }).catch((e: Error) => void message.error(e.message)) }] : []),
  ] : []);
  const home = Boolean(embedded) && !editing; const inOrder = [...widgets].sort((a, b) => a.y - b.y || a.x - b.x);
  const tile = (w: WidgetSpec) => {
    const title = <WidgetTitle widget={w} reading={reading} />; const items = menuOf(w);
    return (
      <section className={`ss-widget ss-widget-${w.kind}${editing ? ' is-editing' : ''}`}>
        <header className="ss-widget-head"><h3>{w.reportId && !editing && !full && !dashboard.run_as ? <Link to={`/reports/${w.reportId}`}>{title}</Link> : title}</h3>{items.length > 0 && !full && <MoreActions label={`More actions for ${w.title ?? 'this widget'}`} items={items} />}</header>
        {w.kind === 'tasks' ? <div className="ss-widget-scroll"><TasksWidget /></div> : w.kind === 'text' ? <p className="ss-longtext">{w.text}</p> : w.kind === 'image' ? <img className="rp-image" src={`${API_URL}/api/dashboards/images/${w.image}`} alt={w.alt ?? ''} /> : <WidgetBody widget={w} reading={reading} fit={home} onDrill={(target, source) => setDrill({ target, source })} />}
      </section>
    );
  };

  const pdf = () => void download(`/api/dashboards/${dashboard.id}/export`, { filters }).catch((e: Error) => void message.error(e.message));
  const edit = () => { setDraft(dashboard.definition); setEditing(true); };
  const everyday: NonNullable<MenuProps['items']> = [{ key: 'refresh', label: `Refresh (from ${formatClock(refreshed)})`, onClick: refresh }, { key: 'full', label: 'Full screen', onClick: toggleFull }];
  const actions = editing ? (
    <><MoreActions items={[{ key: 'settings', label: 'Dashboard settings', onClick: () => setSettings(true) }]}><Button onClick={stop}>Cancel</Button><Button icon={<Icon name="plus" />} onClick={() => setAdding({ widget: null })}>Add widget</Button></MoreActions><Button type="primary" loading={saving} onClick={() => void save({ definition: { ...draft, filters, compare } }).then((ok) => { if (ok) setEditing(false); })}>Save dashboard</Button></>
  ) : full ? <Button onClick={toggleFull}>Exit full screen</Button> : (
    <><MoreActions items={[...everyday, ...(embedded && can('data.export') ? [{ key: 'pdf', label: 'Download PDF', onClick: pdf }] : []), ...(dashboard.canChange && !embedded ? [{ key: 'versions', label: 'Version history', onClick: () => setPanel('versions') }, ...(can('reports.run_as') && dashboard.visibility === 'shared' ? [{ key: 'reader', label: 'Whose numbers', onClick: () => setPanel('reader') }] : [])] : []), ...(menu ?? [])]}>{dashboard.canChange && <Button icon={<Icon name="edit" />} onClick={edit}>Edit</Button>}{extraActions}{!embedded && can('data.export') && widgets.length > 0 && <Button icon={<Icon name="download" />} onClick={pdf}>Download PDF</Button>}</MoreActions></>
  );
  const status = editing ? <Status tone="warn">Editing</Status> : dashboard.archived_at ? <Status tone="none">Archived</Status> : dashboard.official_at ? <Status tone="good">Official</Status> : dashboard.visibility === 'private' ? <Status tone="none">Private</Status> : undefined;

  return (
    <div ref={frame} className={`ss-dash${full ? ' ss-dash-full' : ''}${embedded ? ' ss-dash-embedded' : ''}`}>
      {embedded ? <header className="rp-board-head"><h2>{dashboard.name}{status}</h2><div className="pg-actions">{actions}</div></header> : <Head title={dashboard.name} back={full ? undefined : back} tab="Dashboard" status={status} about={dashboard.description} actions={actions} />}
      {dashboard.run_as && <p className="rp-one">Everybody sees the numbers of {dashboard.run_as_name ?? 'one person'}.</p>}
      {embedded && !editing ? (
        <div className="rp-bar">
          <DashboardFilterBar value={filters} onChange={setFilters} people={definition.people} only={{ date: 'date' }} />
          <MoreFilters active={[filters.program, filters.payer, filters.careManager, filters.site].filter((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v))).length + (compare ? 1 : 0)}>
            <DashboardFilterBar value={filters} onChange={setFilters} people={definition.people} only={{ program: 'program', payer: 'payer', careManager: 'careManager', site: 'site' }} />
            {!dashboard.run_as && filters.date && filters.date !== 'all_time' && <Select className="ss-dash-filter-wide" aria-label="Compare with" value={compare ?? 'none'} options={[{ value: 'none', label: 'No comparison' }, { value: 'previous', label: 'Compare with the period before' }, { value: 'year', label: 'Compare with a year ago' }]} onChange={(v) => setCompare(v === 'none' ? null : (v as 'previous' | 'year'))} />}
          </MoreFilters>
        </div>
      ) : <div className="rp-bar"><DashboardFilterBar fold value={filters} onChange={setFilters} people={definition.people} extraSet={Boolean(compare)} extra={!dashboard.run_as && filters.date && filters.date !== 'all_time' && <Select className="ss-dash-filter-wide" aria-label="Compare with" value={compare ?? 'none'} options={[{ value: 'none', label: 'No comparison' }, { value: 'previous', label: 'Compare with the period before' }, { value: 'year', label: 'Compare with a year ago' }]} onChange={(v) => setCompare(v === 'none' ? null : (v as 'previous' | 'year'))} />} /></div>}
      {!widgets.length ? <Nothing title="No widgets yet" action={dashboard.canChange && !editing && <Button onClick={() => { edit(); setAdding({ widget: null }); }}>Add widget</Button>} />
        : home ? (
          // On Home the parts make one board: figures first, charts two across at one height, and what has nothing to show as a line at the foot.
          <div className="ss-dash-board">{inOrder.map((w) => <HomeSlot key={w.id} widget={w} reading={reading}>{tile({ ...w, h: Math.min(w.h, 4) })}</HomeSlot>)}</div>
        )
        : phone && !editing ? <div className="ss-dash-stack l-grid l-g12 l-one">
          {widgets.some((w) => w.kind === 'metric') && <ul className="rp-counts l-list">{widgets.filter((w) => w.kind === 'metric').map((w) => <CountRow key={w.id} widget={w} title={<WidgetTitle widget={w} reading={reading} />} reading={reading} onDrill={(target, source) => setDrill({ target, source })} more={<MoreActions label={`More actions for ${w.title ?? 'this widget'}`} items={menuOf(w)} />} />)}</ul>}
          {widgets.filter((w) => !['metric', 'report'].includes(w.kind)).map((w) => <div key={w.id} className="ss-dash-stack-item is-figure">{tile(w)}</div>)}
          {widgets.some((w) => w.kind === 'report') && <Section title="Reports"><ul className="rp-counts l-list">{widgets.filter((w) => w.kind === 'report').map((w) => <li key={w.id}><button type="button" className="rp-counts-open" onClick={() => setLarge(w)}><WidgetTitle widget={w} reading={reading} /><Icon name="right" size={16} /></button></li>)}</ul></Section>}
        </div>
        : phone ? <div className="ss-dash-stack l-grid l-g12 l-one">{widgets.map((w) => <div key={w.id} className={`ss-dash-stack-item ss-dash-h-${Math.min(w.h, 8)}${w.kind === 'metric' ? ' is-figure' : ''}`}>{tile(w)}</div>)}</div> : (
          <div ref={containerRef} className="ss-dash-grid">
            {mounted && (
              <ReactGridLayout width={width} layout={widgets.map((w) => ({ i: w.id, x: w.x, y: w.y, w: w.w, h: w.h, minW: 2, minH: 2 }))} gridConfig={{ cols: 12, rowHeight: ROW_HEIGHT, margin: [GUTTER, MARGIN], containerPadding: [0, 0] }} dragConfig={{ enabled: editing, handle: '.ss-widget-head' }} resizeConfig={{ enabled: editing }}
                onLayoutChange={(layout) => { if (editing) setDraft((now) => { const next = now.widgets.map((w) => { const at = layout.find((l) => l.i === w.id); return at ? { ...w, x: at.x, y: at.y, w: at.w, h: at.h } : w; }); return JSON.stringify(next) === JSON.stringify(now.widgets) ? now : { ...now, widgets: next }; }); }}>
                {widgets.map((w) => <div key={w.id}>{tile(w)}</div>)}
              </ReactGridLayout>
            )}
          </div>
        )}
      <WidgetDrawer open={Boolean(adding)} initial={adding?.widget ?? null} onClose={() => setAdding(null)} onSave={place} />
      {settings && <BoardSettingsDrawer open dashboard={dashboard} definition={draft} saving={saving} onClose={() => setSettings(false)} onSave={(values) => { const { refreshSeconds: seconds, ...rest } = values; void save({ ...rest, definition: { ...draft, filters, compare, refreshSeconds: seconds } }).then((ok) => { if (ok) { setSettings(false); setEditing(false); } }); }} />}
      {large && <LargeWidget widget={large} title={<WidgetTitle widget={large} reading={reading} />} reading={reading} onClose={() => setLarge(null)} onDrill={(target, source) => { setLarge(null); setDrill({ target, source }); }} />}
      {how && <HowCounted open onClose={() => setHow(null)} {...(how.reportId ? { reportId: how.reportId } : { definition: how.definition })} title={how.title ?? ''} />}
      {panel === 'versions' && <DashboardVersions dashboard={dashboard} onClose={() => setPanel(null)} />}
      {panel === 'reader' && <ReaderDrawer open dashboard={dashboard} onClose={() => setPanel(null)} />}
      <DrillDrawer source={{ ...(drill?.source ?? {}), dashboard: filters }} target={drill?.target ?? null} onClose={() => setDrill(null)} />
    </div>
  );
}
