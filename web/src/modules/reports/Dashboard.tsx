// A dashboard: a grid of widgets, one bar of filters that applies to every widget, auto refresh, full screen, and an edit mode with drag and resize. Used for
// the home page and /dashboards/:id. Precedent: Looker dashboards and Salesforce Lightning dashboards.
import { App, Button, Drawer, Grid, Skeleton } from 'antd';
import type { MenuProps } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactGridLayout, { useContainerWidth } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { Link } from 'react-router';
import { api, download } from '../../lib/api';
import { agencyToday, formatClock, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import { recordPath } from '../../platform/FieldValue';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Section, Status } from '../../ui/Page';
import { useReportRun, useSavedReport, type ChartType, type DashboardDefinition, type DashboardFilters, type ReportDefinition, type SavedDashboard, type WidgetSpec } from './api';
import { BoardSettingsDrawer, WidgetDrawer } from './DashboardForms';
import { DashboardFilterBar } from './FilterBar';
import { HowCounted } from './HowCounted';
import { DrillDrawer, isChart, MissingModule, NotShownNote, ReportVisual, SummaryTable, type DrillTarget } from './ResultView';

const ROW_HEIGHT = 56; const MARGIN = 16; const GUTTER = 40;
const contentHeight = (h: number) => Math.max(60, h * ROW_HEIGHT + (h - 1) * MARGIN - 48);
type Source = { id?: string; definition?: ReportDefinition };
const sourceOf = (w: WidgetSpec): Source => (w.reportId ? { id: w.reportId } : { definition: w.definition });
/** A filter that a widget's records do not have: said under it, so that nobody reads a figure of today as one of last month. */
const scopeNote = (notApplied: string[]) => [notApplied.includes('date range') ? 'As of today' : null, ...notApplied.filter((x) => x !== 'date range').map((x) => `All ${x}s`)].filter(Boolean).join(', ');

// ---------- Widgets ----------

function TasksWidget() {
  const { can, object: getObject } = useMeta(); const allowed = can('task.view') && Boolean(getObject('task')); const today = agencyToday();
  const tasks = useRecords('task', { filters: [{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, allowed);
  if (!allowed) return <p className="ss-chart-empty">Your role does not open tasks</p>;
  if (tasks.error) return <WidgetFailed retry={() => void tasks.refetch()} />;
  if (tasks.isLoading) return <Skeleton active />;
  if (!tasks.data?.records.length) return <p className="ss-chart-empty">No open tasks</p>;
  return <ul className="rp-tasks">{tasks.data.records.map((t) => <li key={t.id}><Link to={recordPath('task', t.id)}>{String(t.subject)}</Link>{t.due_date ? (String(t.due_date) < today ? <Status tone="bad">Overdue {formatDate(t.due_date)}</Status> : <span>{String(t.due_date) === today ? 'Today' : formatDate(t.due_date)}</span>) : null}</li>)}</ul>;
}

const WidgetFailed = ({ retry, why }: { retry: () => void; why?: string }) => <div className="rp-failed"><p>{why ?? 'Could not load'}</p><Button size="small" onClick={retry}>Try again</Button></div>;

function useWidget(widget: WidgetSpec, filters: DashboardFilters, table = false) {
  const saved = useSavedReport(widget.reportId); const definition = widget.reportId ? saved.data?.definition : widget.definition;
  const run = useReportRun(sourceOf(widget), { dashboard: filters, details: false, compare: widget.compare && widget.kind === 'metric' }, { enabled: widget.reportId ? Boolean(saved.data) : Boolean(widget.definition) });
  const wanted: ChartType = widget.kind === 'metric' ? 'metric' : widget.chart ?? definition?.chart.type ?? 'table';
  // A list of records without groups has only its total to show in a tile.
  const type: ChartType = !table && wanted === 'table' && run.data && !run.data.rowGroups.length && !run.data.colGroups.length ? 'metric' : wanted;
  return { saved, definition, run, type, error: (saved.error ?? run.error) as Error | null };
}

function WidgetBody({ widget, filters, onDrill }: { widget: WidgetSpec; filters: DashboardFilters; onDrill: (target: DrillTarget, source: Source) => void }) {
  const { definition, run, type, error } = useWidget(widget, filters);
  if (error) return <WidgetFailed why={error.message} retry={() => void run.refetch()} />;
  if (!definition || !run.data) return <Skeleton active paragraph={{ rows: widget.kind === 'metric' ? 1 : 3 }} />;
  if (run.data.missing) return <p className="ss-chart-empty">{run.data.missing.message}</p>;
  const note = scopeNote(run.data.notApplied); const target = run.data.totalsOnly || run.data.suppressed ? undefined : (t: DrillTarget) => onDrill(t, sourceOf(widget));
  return (
    <div className={`ss-widget-body${run.isFetching ? ' ss-widget-loading' : ''}`}>
      <div className={isChart(type) || type === 'gauge' || type === 'metric' ? 'ss-widget-visual' : 'ss-widget-scroll'}>
        <ReportVisual result={run.data} definition={definition} type={type} height={contentHeight(widget.h) - (note ? 22 : 0)} onDrill={target} />
      </div>
      {note && <p className="ss-widget-note">{note}</p>}
    </div>
  );
}

/** A widget opened large: the chart, the figures under it, and the way to its report. */
function LargeWidget({ widget, title, filters, onClose, onDrill }: { widget: WidgetSpec; title: ReactNode; filters: DashboardFilters; onClose: () => void; onDrill: (target: DrillTarget, source: Source) => void }) {
  const { definition, run, type, error } = useWidget(widget, filters, true); const r = run.data; const drill = r?.suppressed ? undefined : (t: DrillTarget) => onDrill(t, sourceOf(widget)); const note = r ? scopeNote(r.notApplied) : '';
  return (
    <Drawer open onClose={onClose} size={960} title={title} extra={widget.reportId && <Link to={`/reports/${widget.reportId}`}>Open report</Link>}>
      {error ? <Nothing title="Could not load" action={<Button onClick={() => void run.refetch()}>Try again</Button>}>{error.message}</Nothing> : !r || !definition ? <Skeleton active /> : r.missing ? <MissingModule result={r} /> : (
        <>
          {type !== 'table' && type !== 'pivot' && type !== 'heatmap' && <ReportVisual result={r} definition={definition} type={type} height={360} onDrill={drill} />}
          {r.rowGroups.length + r.colGroups.length > 0 && <Section title="Figures"><SummaryTable result={r} definition={definition} heat={type === 'heatmap'} onDrill={drill} /></Section>}
          <NotShownNote result={r} />{note && <p className="ss-widget-note">{note}</p>}
        </>
      )}
    </Drawer>
  );
}

function WidgetTitle({ widget }: { widget: WidgetSpec }) {
  const saved = useSavedReport(widget.reportId);
  return <>{widget.title ?? saved.data?.full_name ?? (widget.kind === 'tasks' ? 'My tasks' : widget.kind === 'text' ? '' : 'Report')}</>;
}

// ---------- The dashboard ----------

export function DashboardView({ dashboard, embedded, onChanged, back, menu, extraActions }: { dashboard: SavedDashboard; embedded?: boolean; onChanged?: () => void; back?: { to: string; label: string }; menu?: NonNullable<MenuProps['items']>; extraActions?: ReactNode }) {
  const { message, modal } = App.useApp(); const { can } = useMeta(); const client = useQueryClient(); const phone = !Grid.useBreakpoint().md; const { width, containerRef, mounted } = useContainerWidth(); const frame = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState<DashboardFilters>(dashboard.definition.filters ?? {}); const [editing, setEditing] = useState(false); const [draft, setDraft] = useState<DashboardDefinition>(dashboard.definition);
  const [adding, setAdding] = useState<{ widget: WidgetSpec | null } | null>(null); const [settings, setSettings] = useState(false); const [saving, setSaving] = useState(false); const [full, setFull] = useState(false); const [refreshed, setRefreshed] = useState(() => new Date());
  const [drill, setDrill] = useState<{ target: DrillTarget; source: Source } | null>(null); const [large, setLarge] = useState<WidgetSpec | null>(null); const [how, setHow] = useState<WidgetSpec | null>(null);

  useEffect(() => { setDraft(dashboard.definition); setFilters(dashboard.definition.filters ?? {}); setEditing(false); }, [dashboard.id, dashboard.definition]);
  useEffect(() => { const onChange = () => setFull(document.fullscreenElement === frame.current); document.addEventListener('fullscreenchange', onChange); return () => document.removeEventListener('fullscreenchange', onChange); }, []);
  const refresh = useCallback(() => { void client.invalidateQueries({ queryKey: ['reports', 'run'] }); void client.invalidateQueries({ queryKey: ['records', 'task'] }); setRefreshed(new Date()); }, [client]);
  const refreshSeconds = dashboard.definition.refreshSeconds ?? (full ? 300 : null);
  useEffect(() => { if (!refreshSeconds) return undefined; const timer = setInterval(refresh, refreshSeconds * 1000); return () => clearInterval(timer); }, [refreshSeconds, refresh]);

  const definition = editing ? draft : dashboard.definition; const widgets = useMemo(() => [...definition.widgets].sort((a, b) => a.y - b.y || a.x - b.x), [definition.widgets]);
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void frame.current?.requestFullscreen?.().catch(() => void message.info('Full screen is not available in this browser.')); };
  const save = useCallback(async (patch: Record<string, unknown>) => {
    setSaving(true);
    try { await api(`/api/dashboards/${dashboard.id}`, { method: 'PATCH', json: patch }); void message.success('Dashboard saved'); await client.invalidateQueries({ queryKey: ['reports'] }); onChanged?.(); return true; }
    catch (error) { void message.error((error as Error).message); return false; } finally { setSaving(false); }
  }, [dashboard.id, client, message, onChanged]);
  const changed = JSON.stringify(draft) !== JSON.stringify(dashboard.definition) || JSON.stringify(filters) !== JSON.stringify(dashboard.definition.filters ?? {});
  const stop = () => { const leave = () => { setDraft(dashboard.definition); setEditing(false); }; if (changed) void modal.confirm({ title: 'Discard changes?', content: 'What you changed on this dashboard is lost.', okText: 'Discard changes', cancelText: 'Keep editing', okButtonProps: { danger: true }, onOk: leave }); else leave(); };
  const place = (widget: Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> & Partial<Pick<WidgetSpec, 'w' | 'h'>>) => {
    setDraft((now) => {
      const old = now.widgets.find((w) => w.id === widget.id); if (old) return { ...now, widgets: now.widgets.map((w) => (w.id === widget.id ? { ...old, title: undefined, chart: undefined, ...widget, w: old.w, h: old.h } : w)) };
      const size = widget.kind === 'metric' ? { w: 3, h: 2 } : widget.kind === 'text' ? { w: 6, h: 2 } : { w: 6, h: 5 }; return { ...now, widgets: [...now.widgets, { ...size, ...widget, x: 0, y: Math.max(0, ...now.widgets.map((w) => w.y + w.h)) } as WidgetSpec] };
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
    ...(w.reportId ? [{ key: 'open', label: <Link to={`/reports/${w.reportId}`}>Open report</Link> }] : []),
    ...(can('data.export') ? [{ key: 'xlsx', label: 'Download Excel', onClick: () => void download(w.reportId ? `/api/reports/${w.reportId}/export` : '/api/reports/export', { format: 'xlsx', dashboard: filters, ...(w.reportId ? {} : { definition: w.definition, name: w.title ?? 'Report' }) }).catch((e: Error) => void message.error(e.message)) }] : []),
  ] : []);
  const tile = (w: WidgetSpec) => {
    const title = <WidgetTitle widget={w} />; const items = menuOf(w);
    return (
      <section className={`ss-widget ss-widget-${w.kind}${editing ? ' is-editing' : ''}`}>
        <header className="ss-widget-head"><h3>{w.reportId && !editing && !full ? <Link to={`/reports/${w.reportId}`}>{title}</Link> : title}</h3>{items.length > 0 && !full && <MoreActions label={`More actions for ${w.title ?? 'this widget'}`} items={items} />}</header>
        {w.kind === 'tasks' ? <div className="ss-widget-scroll"><TasksWidget /></div> : w.kind === 'text' ? <p className="ss-longtext">{w.text}</p> : <WidgetBody widget={w} filters={filters} onDrill={(target, source) => setDrill({ target, source })} />}
      </section>
    );
  };

  const pdf = () => void download(`/api/dashboards/${dashboard.id}/export`, { filters }).catch((e: Error) => void message.error(e.message));
  const edit = () => { setDraft(dashboard.definition); setEditing(true); };
  const everyday: NonNullable<MenuProps['items']> = [{ key: 'refresh', label: `Refresh (from ${formatClock(refreshed)})`, onClick: refresh }, { key: 'full', label: 'Full screen', onClick: toggleFull }];
  const actions = editing ? (
    <><MoreActions items={[{ key: 'settings', label: 'Dashboard settings', onClick: () => setSettings(true) }]}><Button onClick={stop}>Cancel</Button><Button icon={<Icon name="plus" />} onClick={() => setAdding({ widget: null })}>Add widget</Button></MoreActions><Button type="primary" loading={saving} onClick={() => void save({ definition: { ...draft, filters } }).then((ok) => { if (ok) setEditing(false); })}>Save dashboard</Button></>
  ) : full ? <Button onClick={toggleFull}>Exit full screen</Button> : (
    <><MoreActions items={[...everyday, ...(embedded && can('data.export') ? [{ key: 'pdf', label: 'Download PDF', onClick: pdf }] : []), ...(menu ?? [])]}>{dashboard.canChange && <Button icon={<Icon name="edit" />} onClick={edit}>Edit</Button>}{extraActions}</MoreActions>{!embedded && can('data.export') && widgets.length > 0 && <Button type="primary" icon={<Icon name="download" />} onClick={pdf}>Download PDF</Button>}</>
  );
  const status = editing ? <Status tone="warn">Editing</Status> : dashboard.archived_at ? <Status tone="none">Archived</Status> : dashboard.official_at ? <Status tone="good">Official</Status> : dashboard.visibility === 'private' ? <Status tone="none">Private</Status> : undefined;

  return (
    <div ref={frame} className={`ss-dash${full ? ' ss-dash-full' : ''}${embedded ? ' ss-dash-embedded' : ''}`}>
      {embedded ? <header className="rp-board-head"><h2>{dashboard.name}{status}</h2><div className="pg-actions">{actions}</div></header> : <Head title={dashboard.name} back={full ? undefined : back} tab="Dashboard" status={status} about={dashboard.description} actions={actions} />}
      <div className="rp-bar"><DashboardFilterBar value={filters} onChange={setFilters} /></div>
      {!widgets.length ? <Nothing title="No widgets yet" action={dashboard.canChange && !editing && <Button onClick={() => { edit(); setAdding({ widget: null }); }}>Add widget</Button>} />
        : phone ? <div className="ss-dash-stack">{widgets.map((w) => <div key={w.id} className={`ss-dash-stack-item ss-dash-h-${Math.min(w.h, 8)}${w.kind === 'metric' ? ' is-figure' : ''}`}>{tile(w)}</div>)}</div> : (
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
      {settings && <BoardSettingsDrawer open dashboard={dashboard} definition={draft} saving={saving} onClose={() => setSettings(false)} onSave={(values) => { const { refreshSeconds: seconds, ...rest } = values; void save({ ...rest, definition: { ...draft, filters, refreshSeconds: seconds } }).then((ok) => { if (ok) { setSettings(false); setEditing(false); } }); }} />}
      {large && <LargeWidget widget={large} title={<WidgetTitle widget={large} />} filters={filters} onClose={() => setLarge(null)} onDrill={(target, source) => { setLarge(null); setDrill({ target, source }); }} />}
      {how && <HowCounted open onClose={() => setHow(null)} {...(how.reportId ? { reportId: how.reportId } : { definition: how.definition })} title={how.title ?? ''} />}
      <DrillDrawer source={{ ...(drill?.source ?? {}), dashboard: filters }} target={drill?.target ?? null} onClose={() => setDrill(null)} />
    </div>
  );
}
