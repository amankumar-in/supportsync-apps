// Adding or changing a part of a dashboard, and the dashboard's own settings.
import { Button, Drawer, Form, Input, InputNumber, Select, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { Choose, searchBox } from '../../ui/Choose';
import { CHART_TYPES, emptyDefinition, useReportsHome, type ChartType, type DashboardDefinition, type ReportDefinition, type SavedDashboard, type WidgetSpec } from './api';
import { reportFields } from './fields';
import { useMetrics } from './MetricsPage';

type NewWidget = Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> & Partial<Pick<WidgetSpec, 'w' | 'h'>>;
interface Values { kind: 'report' | 'metric' | 'text' | 'tasks'; title?: string; reportId?: string; chart?: ChartType; text?: string; from: 'library' | 'own'; metric?: string; fn: 'count' | 'sum' | 'avg'; object?: string; field?: string; compare?: boolean; target?: number | null; goal: 'at_least' | 'at_most' }

export function WidgetDrawer({ open, initial, onClose, onSave }: { open: boolean; initial: WidgetSpec | null; onClose: () => void; onSave: (widget: NewWidget) => void }) {
  const home = useReportsHome(); const { meta, can } = useMeta(); const metrics = useMetrics(open); const [form] = Form.useForm<Values>(); const v = Form.useWatch([], form) as Values | undefined;
  const [filters, setFilters] = useState<Filter[]>([]); const [match, setMatch] = useState<'and' | 'or'>('and'); const was = initial?.definition;
  useEffect(() => { if (open) { setFilters((was?.filters ?? []) as Filter[]); setMatch(was?.match ?? 'and'); } }, [open, was]);
  const objects = meta.objects.filter((o) => can(`${o.key}.view`)).sort((a, b) => a.plural.localeCompare(b.plural)); const current = meta.objects.find((o) => o.key === v?.object);
  const numbers = current ? reportFields(current).filter((f) => ['number', 'currency', 'percent'].includes(f.type)) : []; const reports = (home.data?.reports ?? []).filter((r) => r.kind === 'report' && (!r.archived_at || r.id === initial?.reportId) && r.audience !== 'outside');
  const known = (metrics.data?.metrics ?? []).filter((m) => m.may_open); const usedMetric = was?.measures.at(-1)?.metric?.key;
  const save = (x: Values) => {
    const id = initial?.id ?? `w${crypto.randomUUID().slice(0, 8)}`; const title = x.title?.trim() || undefined; const aim = x.target === null || x.target === undefined ? {} : { target: x.target, goal: x.goal };
    if (x.kind === 'report') return onSave({ id, kind: 'report', title, reportId: x.reportId, chart: x.chart });
    if (x.kind === 'text') return onSave({ id, kind: 'text', title, text: x.text, w: initial?.w ?? 6, h: initial?.h ?? 2 });
    if (x.kind === 'tasks') return onSave({ id, kind: 'tasks', title: title ?? 'My tasks' });
    if (x.from === 'library') {
      const m = known.find((k) => k.key === x.metric)!; const last = m.definition.measures.at(-1)!;
      return onSave({ id, kind: 'metric', title: title ?? m.name, compare: x.compare, w: initial?.w ?? 3, h: initial?.h ?? 2, definition: { ...m.definition, rows: [], cols: [], showDetails: false, chart: { type: 'metric', measure: last.id, ...aim } } });
    }
    const numeric = numbers.find((f) => f.key === x.field); const base = was?.object === x.object ? was! : emptyDefinition(x.object!);
    const definition: ReportDefinition = { ...base, filters: filters.filter(filterIsComplete), match, showDetails: false, measures: [{ id: 'value', fn: x.fn, field: x.fn === 'count' ? undefined : x.field, label: title, format: numeric?.type === 'currency' ? 'currency' : numeric?.type === 'percent' ? 'percent' : undefined }], chart: base.rows.length ? base.chart : { type: 'metric', ...aim } };
    return onSave({ id, kind: base.rows.length ? 'report' : 'metric', title: title ?? (x.fn === 'count' ? current!.plural : `${x.fn === 'sum' ? 'Total' : 'Average'} ${(numeric?.label ?? '').toLowerCase()}`), definition, compare: x.compare, w: initial?.w ?? 3, h: initial?.h ?? 2 });
  };
  const start: Values = {
    kind: initial && initial.kind !== 'image' ? (initial.kind === 'report' && was ? 'metric' : initial.kind) : 'report', title: initial?.title, reportId: initial?.reportId, chart: initial?.chart, text: initial?.text, from: was && !usedMetric ? 'own' : 'library', metric: usedMetric, fn: (was?.measures[0]?.fn as Values['fn']) ?? 'count',
    object: was?.object, field: was?.measures[0]?.field, compare: initial?.compare ?? false, target: was?.chart.target ?? null, goal: was?.chart.goal ?? 'at_least',
  };
  return (
    <Drawer open={open} onClose={onClose} size={640} className="ss-form-drawer" title={initial ? 'Change widget' : 'Add widget'} destroyOnHidden footer={<div className="rp-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" onClick={() => form.submit()}>{initial ? 'Save widget' : 'Add widget'}</Button></div>}>
      <Form form={form} layout="vertical" initialValues={start} onFinish={save}>
        <Form.Item name="kind" label="What it shows" rules={[{ required: true, message: 'What it shows is required.' }]}><Choose options={[{ value: 'report', label: 'Report' }, { value: 'metric', label: 'Single figure' }, { value: 'tasks', label: 'My tasks' }, { value: 'text', label: 'Text' }]} /></Form.Item>
        {v?.kind === 'report' && <Form.Item name="reportId" label="Report" rules={[{ required: true, message: 'Report is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} loading={home.isLoading} options={reports.map((r) => ({ value: r.id, label: r.full_name }))} /></Form.Item>}
        {v?.kind === 'report' && <Form.Item name="chart" label="Shown as"><Select allowClear placeholder="As in the report" showSearch={searchBox(CHART_TYPES.length)} options={CHART_TYPES.map((c) => ({ value: c.value, label: c.label }))} /></Form.Item>}
        {v?.kind === 'metric' && (
          <>
            <Form.Item name="from" label="Figure" rules={[{ required: true, message: 'Figure is required.' }]}><Choose options={[{ value: 'library', label: 'A defined metric' }, { value: 'own', label: 'Count records' }]} /></Form.Item>
            {v.from === 'library' ? <Form.Item name="metric" label="Metric" rules={[{ required: true, message: 'Metric is required.' }]} extra={known.find((m) => m.key === v.metric)?.means}><Select showSearch={{ optionFilterProp: 'label' }} loading={metrics.isLoading} options={known.map((m) => ({ value: m.key, label: m.name }))} /></Form.Item> : (
              <>
                <Form.Item name="object" label="Records" rules={[{ required: true, message: 'Records are required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={objects.map((o) => ({ value: o.key, label: o.plural }))} onChange={() => { form.setFieldValue('field', undefined); setFilters([]); }} /></Form.Item>
                <Form.Item name="fn" label="Counted as" rules={[{ required: true, message: 'Counted as is required.' }]}><Choose options={[{ value: 'count', label: 'Number of records' }, { value: 'sum', label: 'Total of a field' }, { value: 'avg', label: 'Average of a field' }]} /></Form.Item>
                {v.fn !== 'count' && <Form.Item name="field" label="Field" rules={[{ required: true, message: 'Field is required.' }]}><Select showSearch={searchBox(numbers.length)} options={numbers.map((f) => ({ value: f.key, label: f.label }))} notFoundContent="These records have no number fields" /></Form.Item>}
                {current && v.object && <Form.Item label="Only records where"><FilterBuilder object={v.object} filters={filters} match={match} onChange={(next, nextMatch) => { setFilters(next); setMatch(nextMatch); }} /></Form.Item>}
              </>
            )}
            <Form.Item label="Target"><div className="rp-target"><Form.Item name="goal" noStyle><Select aria-label="Target" options={[{ value: 'at_least', label: 'At least' }, { value: 'at_most', label: 'At most' }]} /></Form.Item><Form.Item name="target" noStyle><InputNumber aria-label="Target value" /></Form.Item></div></Form.Item>
            <Form.Item name="compare" label="Compare with the period before" valuePropName="checked"><Switch /></Form.Item>
          </>
        )}
        {v?.kind === 'text' && <Form.Item name="text" label="Text" rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input.TextArea rows={5} maxLength={4000} /></Form.Item>}
        <Form.Item name="title" label="Title"><Input maxLength={120} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export interface BoardSettings { name: string; description: string | null; visibility: 'private' | 'shared'; sharedRoles: string[]; defaultRoles: string[]; refreshSeconds: number | null }
export function BoardSettingsDrawer({ open, dashboard, definition, onClose, onSave, saving }: { open: boolean; dashboard: SavedDashboard; definition: DashboardDefinition; onClose: () => void; onSave: (values: BoardSettings) => void; saving?: boolean }) {
  const home = useReportsHome(); const [form] = Form.useForm(); const visibility = Form.useWatch('visibility', form); const roles = (home.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }));
  return (
    <Drawer open={open} onClose={onClose} size={640} className="ss-form-drawer" title="Dashboard settings" destroyOnHidden footer={<div className="rp-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={saving} onClick={() => form.submit()}>Save settings</Button></div>}>
      <Form form={form} layout="vertical" initialValues={{ name: dashboard.name, description: dashboard.description, visibility: dashboard.visibility, sharedRoles: dashboard.shared_roles, defaultRoles: dashboard.default_roles, refresh: definition.refreshSeconds ? Math.round(definition.refreshSeconds / 60) : null }}
        onFinish={(v) => onSave({ name: v.name, description: v.description || null, visibility: v.visibility, sharedRoles: v.sharedRoles ?? [], defaultRoles: v.visibility === 'shared' ? v.defaultRoles ?? [] : [], refreshSeconds: v.refresh ? v.refresh * 60 : null })}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="description" label="Description"><Input maxLength={300} /></Form.Item>
        <Form.Item name="visibility" label="Who can open it" rules={[{ required: true, message: 'Who can open it is required.' }]}><Choose options={[{ value: 'private', label: 'Only me' }, { value: 'shared', label: 'The agency' }]} /></Form.Item>
        {visibility === 'shared' && <Form.Item name="sharedRoles" label="Only these roles"><Select mode="multiple" allowClear showSearch={searchBox(roles.length)} options={roles} placeholder="All roles" /></Form.Item>}
        {visibility === 'shared' && home.data?.can.customize && <Form.Item name="defaultRoles" label="Home page of roles"><Select mode="multiple" allowClear showSearch={searchBox(roles.length)} options={roles} placeholder="No role" /></Form.Item>}
        <Form.Item name="refresh" label="Refresh every (minutes)"><InputNumber min={1} max={1440} precision={0} /></Form.Item>
      </Form>
    </Drawer>
  );
}
