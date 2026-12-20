// A dashboard: a grid of widgets, one bar of filters that applies to every widget, auto refresh,
// full-screen mode and an edit mode with drag and resize. Used for the home page and /dashboards/:id.
import {
  CheckOutlined, CloseOutlined, DeleteOutlined, DownloadOutlined, DragOutlined, EditOutlined, FullscreenExitOutlined, FullscreenOutlined, PlusOutlined, ReloadOutlined, SettingOutlined,
} from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Dropdown, Empty, Form, Grid, Input, InputNumber, List, Modal, Segmented, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactGridLayout, { useContainerWidth } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { Link } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDate, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { recordPath } from '../../platform/FieldValue';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import {
  CHART_TYPES, emptyDefinition, PERIODS, periodLabel, useFilterOptions, useReportRun, useReportsHome, useSavedReport,
  type ChartType, type DashboardDefinition, type DashboardFilters, type ReportDefinition, type SavedDashboard, type WidgetSpec,
} from './api';
import { reportFields } from './fields';
import { DrillDrawer, isChart, MissingModule, ReportVisual, type DrillTarget } from './ResultView';

const ROW_HEIGHT = 56;
const MARGIN = 16;
const contentHeight = (h: number) => Math.max(60, h * ROW_HEIGHT + (h - 1) * MARGIN - 62);

// ---------- Filters ----------

export function DashboardFilterBar({ value, onChange }: { value: DashboardFilters; onChange: (next: DashboardFilters) => void }) {
  const options = useFilterOptions();
  const custom = Array.isArray(value.date);
  const set = (patch: DashboardFilters) => onChange({ ...value, ...patch });
  const pick = (list: Array<{ id: string; name: string }> | undefined) => (list ?? []).map((item) => ({ value: item.id, label: item.name }));
  return (
    <div className="ss-dash-filters" role="group" aria-label="Filters for every widget">
      <Select
        className="ss-dash-filter" aria-label="Period" value={custom ? 'custom' : value.date ?? 'all_time'}
        onChange={(next) => set({ date: next === 'custom' ? [dayjs().startOf('month').format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD')] : next === 'all_time' ? null : next })}
        options={[...PERIODS, { value: 'custom', label: 'Custom dates' }]} showSearch={{ optionFilterProp: 'label' }}
      />
      {custom && (
        <DatePicker.RangePicker
          className="ss-dash-filter-wide" allowEmpty={[true, true]} format="MM/DD/YYYY" aria-label="Custom dates"
          value={[(value.date as [string | null, string | null])[0] ? dayjs((value.date as [string, string])[0]) : null, (value.date as [string | null, string | null])[1] ? dayjs((value.date as [string, string])[1]) : null]}
          onChange={(range) => set({ date: [range?.[0]?.format('YYYY-MM-DD') ?? null, range?.[1]?.format('YYYY-MM-DD') ?? null] })}
        />
      )}
      {(options.data?.programs.length ?? 0) > 0 && <Select className="ss-dash-filter" mode="multiple" allowClear maxTagCount={1} placeholder="All programs" aria-label="Program" value={value.program ?? []} onChange={(program) => set({ program })} options={pick(options.data?.programs)} showSearch={{ optionFilterProp: 'label' }} />}
      {(options.data?.payers.length ?? 0) > 0 && <Select className="ss-dash-filter" mode="multiple" allowClear maxTagCount={1} placeholder="All payers" aria-label="Payer" value={value.payer ?? []} onChange={(payer) => set({ payer })} options={pick(options.data?.payers)} showSearch={{ optionFilterProp: 'label' }} />}
      <Select className="ss-dash-filter" mode="multiple" allowClear maxTagCount={1} placeholder="All care managers" aria-label="Care manager" value={value.careManager ?? []} onChange={(careManager) => set({ careManager })} options={[{ value: 'me', label: 'Me' }, ...pick(options.data?.people)]} showSearch={{ optionFilterProp: 'label' }} />
      {(options.data?.teams.length ?? 0) > 0 && <Select className="ss-dash-filter" allowClear placeholder="All teams" aria-label="Team" value={value.team ?? undefined} onChange={(team) => set({ team: team ?? null })} options={pick(options.data?.teams)} />}
    </div>
  );
}

// ---------- Widgets ----------

function TasksWidget() {
  const { can, object: getObject } = useMeta();
  const allowed = can('task.view') && Boolean(getObject('task'));
  const tasks = useRecords('task', { filters: [{ field: 'assignee_id', op: 'in', value: ['me'] }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, allowed);
  const today = dayjs().format('YYYY-MM-DD');
  if (!allowed) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Your role does not include tasks" />;
  if (tasks.isLoading) return <Skeleton active />;
  if (!tasks.data?.records.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing waiting on you" />;
  return (
    <List
      size="small" dataSource={tasks.data.records}
      renderItem={(task) => (
        <List.Item extra={task.due_date ? <Tag color={String(task.due_date) < today ? 'red' : String(task.due_date) === today ? 'gold' : undefined}>{String(task.due_date) < today ? 'Overdue · ' : ''}{formatDate(task.due_date)}</Tag> : null}>
          <Link to={recordPath('task', task.id)}>{String(task.subject)}</Link>
        </List.Item>
      )}
    />
  );
}

function WidgetBody({ widget, filters, refreshSeconds, onDrill }: { widget: WidgetSpec; filters: DashboardFilters; refreshSeconds?: number | null; onDrill: (target: DrillTarget, source: { id?: string; definition?: ReportDefinition }) => void }) {
  const saved = useSavedReport(widget.reportId);
  const definition = widget.reportId ? saved.data?.definition : widget.definition;
  const source = widget.reportId ? { id: widget.reportId } : { definition: widget.definition };
  const run = useReportRun(source, { dashboard: filters, details: false, compare: widget.compare && widget.kind === 'metric' }, { enabled: widget.reportId ? Boolean(saved.data) : Boolean(widget.definition), refetchInterval: refreshSeconds ? refreshSeconds * 1000 : false });
  const error = saved.error ?? run.error;
  if (error) return <Alert type="warning" showIcon title={(error as Error).message} />;
  if (!definition || !run.data) return <Skeleton active paragraph={{ rows: widget.kind === 'metric' ? 1 : 3 }} />;
  if (run.data.missing) return <MissingModule result={run.data} />;
  const type: ChartType = widget.kind === 'metric' ? 'metric' : widget.chart ?? definition.chart.type;
  const height = contentHeight(widget.h);
  return (
    <div className={`ss-widget-body${run.isFetching ? ' ss-widget-loading' : ''}`}>
      <div className={isChart(type) || type === 'gauge' || type === 'metric' ? 'ss-widget-visual' : 'ss-widget-scroll'}>
        <ReportVisual result={run.data} definition={definition} type={type === 'table' && !run.data.rowGroups.length && !run.data.colGroups.length ? 'metric' : type} height={height - (run.data.notApplied.length ? 22 : 0)} onDrill={(target) => onDrill(target, source)} />
      </div>
      {run.data.notApplied.length > 0 && <Typography.Text type="secondary" className="ss-widget-note">Not limited by {run.data.notApplied.join(', ')}</Typography.Text>}
    </div>
  );
}

// ---------- Adding and changing widgets ----------

function WidgetDialog({ open, initial, onCancel, onSave }: { open: boolean; initial: WidgetSpec | null; onCancel: () => void; onSave: (widget: Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> & Partial<Pick<WidgetSpec, 'w' | 'h'>>) => void }) {
  const home = useReportsHome();
  const { meta, can } = useMeta();
  const [kind, setKind] = useState<'report' | 'metric' | 'text' | 'tasks'>('report');
  const [title, setTitle] = useState('');
  const [reportId, setReportId] = useState<string>();
  const [chart, setChart] = useState<ChartType>();
  const [text, setText] = useState('');
  const [compare, setCompare] = useState(false);
  const [object, setObject] = useState('episode');
  const [fn, setFn] = useState<'count' | 'sum' | 'avg'>('count');
  const [field, setField] = useState<string>();
  const [filters, setFilters] = useState<Filter[]>([]);
  const [match, setMatch] = useState<'and' | 'or'>('and');

  useEffect(() => {
    if (!open) return;
    const definition = initial?.definition;
    setKind(initial ? (initial.kind === 'report' && initial.definition ? 'metric' : initial.kind) : 'report');
    setTitle(initial?.title ?? '');
    setReportId(initial?.reportId);
    setChart(initial?.chart);
    setText(initial?.text ?? '');
    setCompare(Boolean(initial?.compare));
    setObject(definition?.object ?? 'episode');
    setFn((definition?.measures[0]?.fn as 'count' | 'sum' | 'avg') ?? 'count');
    setField(definition?.measures[0]?.field);
    setFilters((definition?.filters ?? []) as Filter[]);
    setMatch(definition?.match ?? 'and');
  }, [open, initial]);

  const objects = meta.objects.filter((o) => can(`${o.key}.view`)).sort((a, b) => a.plural.localeCompare(b.plural));
  const current = meta.objects.find((o) => o.key === object);
  const numbers = current ? reportFields(current).filter((f) => ['number', 'currency', 'percent'].includes(f.type)) : [];
  const reports = (home.data?.reports ?? []).filter((r) => r.kind === 'report');
  const ok = kind === 'report' ? Boolean(reportId) : kind === 'metric' ? Boolean(current) && (fn === 'count' || Boolean(field)) : kind === 'text' ? Boolean(text.trim()) : true;

  const save = () => {
    const id = initial?.id ?? `w${crypto.randomUUID().slice(0, 8)}`;
    if (kind === 'report') return onSave({ id, kind, title: title.trim() || undefined, reportId, chart });
    if (kind === 'text') return onSave({ id, kind, title: title.trim() || undefined, text, w: initial?.w ?? 6, h: initial?.h ?? 2 });
    if (kind === 'tasks') return onSave({ id, kind, title: title.trim() || 'My next tasks' });
    const numeric = numbers.find((f) => f.key === field);
    const base = initial?.definition?.object === object ? initial.definition : emptyDefinition(object);
    const definition: ReportDefinition = {
      ...base, filters: filters.filter(filterIsComplete), match, showDetails: false,
      measures: [{ id: 'value', fn, field: fn === 'count' ? undefined : field, label: title.trim() || undefined, format: numeric?.type === 'currency' ? 'currency' : numeric?.type === 'percent' ? 'percent' : undefined }],
      chart: base.rows.length ? base.chart : { type: 'metric' },
    };
    return onSave({ id, kind: base.rows.length ? 'report' : 'metric', title: title.trim() || `${fn === 'count' ? 'Number of' : fn === 'sum' ? 'Total' : 'Average'} ${fn === 'count' ? current!.plural.toLowerCase() : numeric?.label.toLowerCase() ?? ''}`, definition, compare, w: initial?.w ?? 3, h: initial?.h ?? 2 });
  };

  return (
    <Modal open={open} title={initial ? 'Change widget' : 'Add a widget'} onCancel={onCancel} onOk={save} okText={initial ? 'Save widget' : 'Add widget'} okButtonProps={{ disabled: !ok }} width={720} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="What to show">
          <Segmented block value={kind} onChange={(value) => setKind(value as typeof kind)} options={[{ value: 'report', label: 'A saved report' }, { value: 'metric', label: 'A quick number' }, { value: 'tasks', label: 'My tasks' }, { value: 'text', label: 'Text' }]} />
        </Form.Item>
        {kind === 'report' && (
          <>
            <Form.Item label="Report" required>
              <Select showSearch={{ optionFilterProp: 'label' }} value={reportId} onChange={setReportId} placeholder="Choose a report" loading={home.isLoading} options={reports.map((r) => ({ value: r.id, label: r.name }))} />
            </Form.Item>
            <Form.Item label="Show it as" help="Leave empty to use the chart saved with the report.">
              <Select allowClear value={chart} onChange={setChart} placeholder="The report’s own chart" options={CHART_TYPES.map((c) => ({ value: c.value, label: c.label }))} />
            </Form.Item>
          </>
        )}
        {kind === 'metric' && (
          <>
            <Form.Item label="Count or total" required>
              <Space.Compact block>
                <Select className="ss-dash-fn" value={fn} onChange={setFn} options={[{ value: 'count', label: 'Number of' }, { value: 'sum', label: 'Total of' }, { value: 'avg', label: 'Average of' }]} aria-label="How to work it out" />
                {fn !== 'count' && <Select className="ss-full" value={field} onChange={setField} placeholder="Choose a number field" options={numbers.map((f) => ({ value: f.key, label: f.label }))} aria-label="Number field" />}
                <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} value={object} onChange={(next) => { setObject(next); setField(undefined); setFilters([]); }} options={objects.map((o) => ({ value: o.key, label: fn === 'count' ? o.plural : `on ${o.plural.toLowerCase()}` }))} aria-label="Record type" />
              </Space.Compact>
            </Form.Item>
            {current && <Form.Item label="Only count records where"><div className="ss-filters-inline"><FilterBuilder object={object} filters={filters} match={match} onChange={(next, nextMatch) => { setFilters(next); setMatch(nextMatch); }} /></div></Form.Item>}
            <Form.Item label="Compare with the period before" help="Shows how much the number went up or down, using the dashboard’s period."><Switch checked={compare} onChange={setCompare} /></Form.Item>
          </>
        )}
        {kind === 'text' && <Form.Item label="Text" required><Input.TextArea rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} placeholder="A note, a heading or instructions for the team" /></Form.Item>}
        <Form.Item label="Title" help={kind === 'report' ? 'Leave empty to use the report’s name.' : undefined}><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></Form.Item>
      </Form>
    </Modal>
  );
}

function SettingsDialog({ open, dashboard, definition, onCancel, onSave }: { open: boolean; dashboard: SavedDashboard; definition: DashboardDefinition; onCancel: () => void; onSave: (values: { name: string; description: string | null; visibility: 'private' | 'shared'; sharedRoles: string[]; defaultRoles: string[]; refreshSeconds: number | null }) => void }) {
  const home = useReportsHome();
  const [form] = Form.useForm();
  const visibility = Form.useWatch('visibility', form);
  const roles = (home.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }));
  return (
    <Modal open={open} title="Dashboard settings" onCancel={onCancel} onOk={() => form.submit()} okText="Save settings" destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: dashboard.name, description: dashboard.description, visibility: dashboard.visibility, sharedRoles: dashboard.shared_roles, defaultRoles: dashboard.default_roles, refresh: definition.refreshSeconds ? Math.round(definition.refreshSeconds / 60) : null }}
        onFinish={(v) => onSave({ name: v.name, description: v.description || null, visibility: v.visibility, sharedRoles: v.sharedRoles ?? [], defaultRoles: v.visibility === 'shared' ? v.defaultRoles ?? [] : [], refreshSeconds: v.refresh ? v.refresh * 60 : null })}>
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the dashboard a name.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <Form.Item name="visibility" label="Who can open it"><Segmented options={[{ value: 'private', label: 'Only me' }, { value: 'shared', label: 'Shared' }]} /></Form.Item>
        {visibility === 'shared' && <Form.Item name="sharedRoles" label="Share with these roles" help="Leave empty to share with everyone who can open reports."><Select mode="multiple" allowClear options={roles} placeholder="Everyone who can open reports" /></Form.Item>}
        {visibility === 'shared' && home.data?.can.customize && <Form.Item name="defaultRoles" label="Home dashboard for these roles" help="People in these roles see this dashboard on their home page unless they pin another one."><Select mode="multiple" allowClear options={roles} placeholder="No role" /></Form.Item>}
        <Form.Item name="refresh" label="Refresh automatically every (minutes)" help="Leave empty to refresh only when someone asks."><InputNumber min={1} max={1440} /></Form.Item>
      </Form>
    </Modal>
  );
}

// ---------- The dashboard ----------

export function DashboardView({ dashboard, embedded, onChanged, extraActions }: { dashboard: SavedDashboard; embedded?: boolean; onChanged?: () => void; extraActions?: React.ReactNode }) {
  const { message, modal } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const phone = !screens.md;
  const { width, containerRef, mounted } = useContainerWidth();
  const frame = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState<DashboardFilters>(dashboard.definition.filters ?? {});
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DashboardDefinition>(dashboard.definition);
  const [dialog, setDialog] = useState<{ widget: WidgetSpec | null } | null>(null);
  const [settings, setSettings] = useState(false);
  const [saving, setSaving] = useState(false);
  const [full, setFull] = useState(false);
  const [refreshed, setRefreshed] = useState(() => new Date());
  const [drill, setDrill] = useState<{ target: DrillTarget; source: { id?: string; definition?: ReportDefinition } } | null>(null);

  useEffect(() => { setDraft(dashboard.definition); setFilters(dashboard.definition.filters ?? {}); setEditing(false); }, [dashboard.id, dashboard.definition]);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const refreshSeconds = dashboard.definition.refreshSeconds ?? (full ? 300 : null);
  useEffect(() => {
    if (!refreshSeconds) return undefined;
    const timer = setInterval(() => setRefreshed(new Date()), refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [refreshSeconds]);

  const definition = editing ? draft : dashboard.definition;
  const widgets = useMemo(() => [...definition.widgets].sort((a, b) => a.y - b.y || a.x - b.x), [definition.widgets]);
  const refresh = () => { void client.invalidateQueries({ queryKey: ['reports', 'run'] }); void client.invalidateQueries({ queryKey: ['records', 'task'] }); setRefreshed(new Date()); };
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void frame.current?.requestFullscreen?.().catch(() => message.info('Full screen is not available in this browser.')); };

  const save = useCallback(async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await api(`/api/dashboards/${dashboard.id}`, { method: 'PATCH', json: patch });
      message.success('Dashboard saved');
      await client.invalidateQueries({ queryKey: ['reports'] });
      onChanged?.();
      return true;
    } catch (error) {
      message.error((error as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }, [dashboard.id, client, message, onChanged]);

  const saveLayout = async () => { if (await save({ definition: { ...draft, filters } })) setEditing(false); };
  const placeWidget = (widget: Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> & Partial<Pick<WidgetSpec, 'w' | 'h'>>) => {
    setDraft((current) => {
      const existing = current.widgets.find((w) => w.id === widget.id);
      if (existing) return { ...current, widgets: current.widgets.map((w) => (w.id === widget.id ? { ...existing, ...widget, w: existing.w, h: existing.h } : w)) };
      const bottom = Math.max(0, ...current.widgets.map((w) => w.y + w.h));
      const size = widget.kind === 'metric' ? { w: 3, h: 2 } : widget.kind === 'text' ? { w: 6, h: 2 } : { w: 6, h: 5 };
      return { ...current, widgets: [...current.widgets, { ...size, ...widget, x: 0, y: bottom } as WidgetSpec] };
    });
    setDialog(null);
  };
  const removeWidget = (id: string) => setDraft((current) => ({ ...current, widgets: current.widgets.filter((w) => w.id !== id) }));
  const resizeBy = (id: string, dw: number, dh: number) => setDraft((current) => ({ ...current, widgets: current.widgets.map((w) => (w.id === id ? { ...w, w: Math.max(2, Math.min(12, w.w + dw)), h: Math.max(2, Math.min(12, w.h + dh)) } : w)) }));
  const move = (id: string, direction: -1 | 1) => setDraft((current) => {
    // Keyboard and phone reordering: swap places with the neighbour in reading order.
    const ordered = [...current.widgets].sort((a, b) => a.y - b.y || a.x - b.x);
    const index = ordered.findIndex((w) => w.id === id);
    const other = ordered[index + direction];
    if (index < 0 || !other) return current;
    const mine = ordered[index]!;
    return { ...current, widgets: current.widgets.map((w) => (w.id === mine.id ? { ...w, x: other.x, y: other.y } : w.id === other.id ? { ...w, x: mine.x, y: mine.y } : w)) };
  });

  const card = (widget: WidgetSpec) => {
    const title = widget.title ?? <WidgetTitle widget={widget} />;
    const link = widget.reportId && !editing && !full ? `/reports/${widget.reportId}` : null;
    return (
      <Card
        size="small" className={`ss-widget ss-widget-${widget.kind}`} title={<span className="ss-widget-title">{editing && !phone && <DragOutlined className="ss-widget-handle" aria-hidden />}{link ? <Link to={link}>{title}</Link> : title}</span>}
        extra={editing ? (
          <Dropdown trigger={['click']} menu={{ items: [
            ...(widget.kind !== 'tasks' ? [{ key: 'edit', label: 'Change what it shows', icon: <EditOutlined />, onClick: () => setDialog({ widget }) }] : []),
            { key: 'left', label: 'Move earlier', onClick: () => move(widget.id, -1) }, { key: 'right', label: 'Move later', onClick: () => move(widget.id, 1) },
            { key: 'wider', label: 'Wider', onClick: () => resizeBy(widget.id, 1, 0) }, { key: 'narrower', label: 'Narrower', onClick: () => resizeBy(widget.id, -1, 0) },
            { key: 'taller', label: 'Taller', onClick: () => resizeBy(widget.id, 0, 1) }, { key: 'shorter', label: 'Shorter', onClick: () => resizeBy(widget.id, 0, -1) },
            { type: 'divider' as const }, { key: 'remove', label: 'Remove', danger: true, icon: <DeleteOutlined />, onClick: () => removeWidget(widget.id) },
          ] }}>
            <Button size="small" type="text" icon={<SettingOutlined />} aria-label={`Change the widget ${typeof title === 'string' ? title : ''}`} />
          </Dropdown>
        ) : null}
      >
        {widget.kind === 'tasks' ? <div className="ss-widget-scroll"><TasksWidget /></div>
          : widget.kind === 'text' ? <Typography.Paragraph className="ss-longtext">{widget.text}</Typography.Paragraph>
            : <WidgetBody key={refreshed.getTime()} widget={widget} filters={filters} refreshSeconds={null} onDrill={(target, source) => setDrill({ target, source })} />}
      </Card>
    );
  };

  return (
    <div ref={frame} className={`ss-dash${full ? ' ss-dash-full' : ''}${embedded ? ' ss-dash-embedded' : ''}`}>
      <div className="ss-dash-bar">
        {full && <Typography.Title level={3} className="ss-page-title">{dashboard.name}</Typography.Title>}
        <DashboardFilterBar value={filters} onChange={setFilters} />
        <span className="ss-toolbar-spacer" />
        <Space wrap className="ss-dash-actions">
          <Tooltip title={`Numbers as of ${dayjs(refreshed).format('h:mm A')}${refreshSeconds ? ` · refreshes every ${Math.round(refreshSeconds / 60)} min` : ''}`}>
            <Button icon={<ReloadOutlined />} onClick={refresh} aria-label="Refresh the numbers">{screens.lg ? `Updated ${fromNow(refreshed)}` : null}</Button>
          </Tooltip>
          {!editing && <Tooltip title={full ? 'Leave full screen' : 'Full screen (for a wall display)'}><Button icon={full ? <FullscreenExitOutlined /> : <FullscreenOutlined />} onClick={toggleFull} aria-label={full ? 'Leave full screen' : 'Full screen'} /></Tooltip>}
          {!editing && !full && can('data.export') && <Tooltip title="Download as PDF"><Button icon={<DownloadOutlined />} aria-label="Download as PDF" onClick={() => void download(`/api/dashboards/${dashboard.id}/export`, { filters }).catch((error: Error) => message.error(error.message))} /></Tooltip>}
          {!full && dashboard.canChange && !editing && <Button icon={<EditOutlined />} onClick={() => { setDraft(dashboard.definition); setEditing(true); }}>{phone ? null : 'Edit'}</Button>}
          {editing && (
            <>
              <Button icon={<PlusOutlined />} onClick={() => setDialog({ widget: null })}>Add widget</Button>
              <Button icon={<SettingOutlined />} onClick={() => setSettings(true)}>{phone ? null : 'Settings'}</Button>
              <Button icon={<CloseOutlined />} onClick={() => modal.confirm({ title: 'Leave without saving?', content: 'Your changes to this dashboard will be lost.', okText: 'Leave', cancelText: 'Keep editing', onOk: () => { setDraft(dashboard.definition); setEditing(false); } })}>Cancel</Button>
              <Button type="primary" icon={<CheckOutlined />} loading={saving} onClick={() => void saveLayout()}>Save</Button>
            </>
          )}
          {!editing && !full && extraActions}
        </Space>
      </div>
      {editing && <Alert className="ss-tight" type="info" showIcon title={phone ? 'Use each widget’s settings button to move, resize or remove it.' : 'Drag a widget by its title to move it and by its corner to resize it. The settings button on each widget does the same from the keyboard.'} />}
      {!widgets.length ? (
        <Empty className="ss-dash-empty" description="This dashboard has no widgets yet.">{dashboard.canChange && <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditing(true); setDialog({ widget: null }); }}>Add a widget</Button>}</Empty>
      ) : phone ? (
        <div className="ss-dash-stack">{widgets.map((widget) => <div key={widget.id} className={`ss-dash-stack-item ss-dash-h-${Math.min(widget.h, 8)}`}>{card(widget)}</div>)}</div>
      ) : (
        <div ref={containerRef} className="ss-dash-grid">
          {mounted && (
            <ReactGridLayout
              width={width}
              layout={widgets.map((w) => ({ i: w.id, x: w.x, y: w.y, w: w.w, h: w.h, minW: 2, minH: 2 }))}
              gridConfig={{ cols: 12, rowHeight: ROW_HEIGHT, margin: [MARGIN, MARGIN], containerPadding: [0, 0] }}
              dragConfig={{ enabled: editing, handle: '.ant-card-head' }}
              resizeConfig={{ enabled: editing }}
              onLayoutChange={(layout) => {
                if (!editing) return;
                setDraft((current) => {
                  const next = current.widgets.map((w) => { const item = layout.find((l) => l.i === w.id); return item ? { ...w, x: item.x, y: item.y, w: item.w, h: item.h } : w; });
                  return JSON.stringify(next) === JSON.stringify(current.widgets) ? current : { ...current, widgets: next };
                });
              }}
            >
              {widgets.map((widget) => <div key={widget.id}>{card(widget)}</div>)}
            </ReactGridLayout>
          )}
        </div>
      )}
      <WidgetDialog open={Boolean(dialog)} initial={dialog?.widget ?? null} onCancel={() => setDialog(null)} onSave={placeWidget} />
      {settings && (
        <SettingsDialog open dashboard={dashboard} definition={draft} onCancel={() => setSettings(false)} onSave={async (values) => {
          const { refreshSeconds: seconds, ...rest } = values;
          if (await save({ ...rest, definition: { ...draft, filters, refreshSeconds: seconds } })) { setSettings(false); setEditing(false); }
        }} />
      )}
      <DrillDrawer source={{ ...(drill?.source ?? {}), dashboard: filters }} target={drill?.target ?? null} onClose={() => setDrill(null)} />
    </div>
  );
}

function WidgetTitle({ widget }: { widget: WidgetSpec }) {
  const saved = useSavedReport(widget.reportId);
  return <>{saved.data?.name ?? (widget.kind === 'tasks' ? 'My next tasks' : widget.kind === 'text' ? 'Note' : 'Widget')}</>;
}

export { periodLabel };
