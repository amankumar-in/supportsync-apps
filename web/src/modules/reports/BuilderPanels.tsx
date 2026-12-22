// The two side panels of the report builder: the field tree (left) and the properties (right),
// with the small dialogs for calculated columns, ranges and conditional measures.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, EditOutlined, FilterOutlined, FunctionOutlined, PlusOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Collapse, Empty, Form, Input, InputNumber, Modal, Popover, Select, Space, Tag, Tooltip, Tree, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { CHART_TYPES, type BucketSpec, type CalcSpec, type GroupSpec, type Highlight, type MeasureFn, type MeasureSpec, type ReportDefinition, type ValueFormat } from './api';
import { fieldTree, filterTree, KIND_WORDS, pathInfo, type FieldNode, type ValueKind } from './fields';
import { slugId } from './format';

type Change = (patch: Partial<ReportDefinition>) => void;
export interface PanelProps { definition: ReportDefinition; onChange: Change }

const FN_OPTIONS: Array<{ value: MeasureFn; label: string }> = [
  { value: 'count', label: 'Record count' }, { value: 'count_distinct', label: 'Unique count' }, { value: 'sum', label: 'Sum' }, { value: 'avg', label: 'Average' },
  { value: 'median', label: 'Median' }, { value: 'min', label: 'Minimum' }, { value: 'max', label: 'Maximum' }, { value: 'formula', label: 'Formula' },
];
const FORMAT_OPTIONS: Array<{ value: ValueFormat; label: string }> = [{ value: 'number', label: 'Number' }, { value: 'currency', label: 'Currency' }, { value: 'percent', label: 'Percent' }, { value: 'days', label: 'Days' }];
const GRAINS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }];
const KIND_TAG: Record<ValueKind, string> = { text: 'Aa', number: '#', date: 'Date', yesno: 'Y/N', choice: 'List', record: 'Link', person: 'Person', bucket: 'Range', other: '' };

// ---------- Left: fields ----------

export function FieldPanel({ definition, onChange, onObject, lockObject }: PanelProps & { onObject: (object: string) => void; lockObject?: boolean }) {
  const { meta, object: getObject, can } = useMeta();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<FieldNode | null>(null);
  const [expanded, setExpanded] = useState<React.Key[]>([]);
  const tree = useMemo(() => fieldTree(getObject, can, definition.object, can('phi.sensitive')), [getObject, can, definition.object]);
  const shown = useMemo(() => filterTree(tree, search), [tree, search]);
  const index = useMemo(() => { const map = new Map<string, FieldNode>(); const walk = (nodes: FieldNode[]) => nodes.forEach((n) => { map.set(n.key, n); if (n.children) walk(n.children); }); walk(tree); return map; }, [tree]);
  const objects = meta.objects.filter((o) => can(`${o.key}.view`)).sort((a, b) => a.plural.localeCompare(b.plural));
  const used = new Set([...definition.columns.map((c) => c.field), ...definition.rows.map((g) => g.field), ...definition.cols.map((g) => g.field), ...definition.measures.map((m) => m.field ?? '')]);
  const allKeys = useMemo(() => { const keys: string[] = []; const walk = (nodes: FieldNode[]) => nodes.forEach((n) => { if (n.children?.length) { keys.push(n.key); walk(n.children); } }); walk(shown); return keys; }, [shown]);

  const info = selected ? pathInfo(getObject, definition, selected.key) : null;
  const numeric = selected?.kind === 'number';
  const add = {
    column: () => selected && !definition.columns.some((c) => c.field === selected.key) && onChange({ columns: [...definition.columns, { field: selected.key }] }),
    row: () => selected && onChange({ rows: [...definition.rows, { field: selected.key, ...(selected.kind === 'date' ? { grain: 'month' as const } : {}) }].slice(0, 3) }),
    col: () => selected && onChange({ cols: [...definition.cols, { field: selected.key, ...(selected.kind === 'date' ? { grain: 'month' as const } : {}) }].slice(0, 2) }),
    measure: () => selected && onChange({ measures: [...definition.measures, { id: slugId(`${numeric ? 'total' : 'different'} ${selected.title}`, definition.measures.map((m) => m.id)), fn: (numeric ? 'sum' : 'count_distinct') as MeasureFn, field: selected.key }].slice(0, 12) }),
    filter: () => selected && onChange({ filters: [...definition.filters, { field: selected.key, op: selected.kind === 'date' ? 'relative' : ['choice', 'record', 'person'].includes(selected.kind) ? 'in' : selected.kind === 'number' ? 'gte' : selected.kind === 'yesno' ? 'eq' : 'contains' }] }),
  };

  return (
    <div className="ss-rb-fields">
      <label className="ss-rb-label" htmlFor="rb-object">Report type</label>
      <Select id="rb-object" className="ss-full" showSearch={{ optionFilterProp: 'label' }} value={definition.object} disabled={lockObject} onChange={onObject} options={objects.map((o) => ({ value: o.key, label: o.plural }))} />
      <Input.Search className="ss-rb-search" allowClear placeholder="Search fields" aria-label="Search fields" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="ss-rb-tree" aria-label="Fields">
        {shown.length ? (
          <Tree<FieldNode>
            blockNode treeData={shown} fieldNames={{ key: 'key', title: 'title', children: 'children' }} height={380}
            expandedKeys={search ? allKeys : expanded} onExpand={(keys) => setExpanded(keys)}
            selectedKeys={selected ? [selected.key] : []} onSelect={(_, event) => setSelected(index.get(String(event.node.key)) ?? null)}
            titleRender={(node) => (
              <span className="ss-rb-node" title={node.help}>
                <span className="ss-rb-node-title">{node.title}</span>
                {used.has(node.key) && <span className="ss-rb-used" aria-label="in use" />}
                <span className="ss-rb-kind">{KIND_TAG[node.kind]}</span>
              </span>
            )}
          />
        ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No fields" />}
      </div>
      <div className="ss-rb-add" aria-live="polite">
        {selected && info ? (
          <>
            <Typography.Text strong className="ss-rb-selected">{info.label}</Typography.Text>
            <Typography.Text type="secondary" className="ss-rb-selected-kind">{KIND_WORDS[selected.kind]}{selected.help ? ` · ${selected.help}` : ''}</Typography.Text>
            <Space wrap size={6}>
              <Button size="small" onClick={add.column}>Add column</Button>
              <Button size="small" onClick={add.row} disabled={definition.rows.length >= 3}>Group by rows</Button>
              <Button size="small" onClick={add.col} disabled={definition.cols.length >= 2}>Group by columns</Button>
              <Button size="small" onClick={add.measure} disabled={selected.kind === 'other'}>{numeric ? 'Summarize: sum' : 'Summarize: unique count'}</Button>
              <Button size="small" icon={<FilterOutlined />} onClick={add.filter}>Filter</Button>
            </Space>
          </>
        ) : <Typography.Text type="secondary">Select a field</Typography.Text>}
      </div>
    </div>
  );
}

// ---------- Small pieces ----------

function Mover({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (to: number) => void; onRemove: () => void; label: string }) {
  return (
    <span className="ss-rb-mover">
      <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${label} up`} />
      <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${label} down`} />
      <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={onRemove} aria-label={`Remove ${label}`} />
    </span>
  );
}
const moved = <T,>(list: T[], from: number, to: number) => { const next = [...list]; const [item] = next.splice(from, 1); next.splice(to, 0, item!); return next; };
const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);
const replaced = <T,>(list: T[], index: number, patch: Partial<T>) => list.map((item, i) => (i === index ? { ...item, ...patch } : item));

function useFieldOptions(definition: ReportDefinition, kinds?: ValueKind[]) {
  const { object: getObject, can } = useMeta();
  return useMemo(() => {
    const out: Array<{ value: string; label: string }> = [];
    const walk = (nodes: FieldNode[], trail: string) => nodes.forEach((node) => {
      const label = trail ? `${trail} › ${node.title}` : node.title;
      if (!kinds || kinds.includes(node.kind)) out.push({ value: node.key, label });
      if (node.children) walk(node.children, label);
    });
    walk(fieldTree(getObject, can, definition.object, can('phi.sensitive')), '');
    for (const calc of definition.calcs) if (!kinds || kinds.includes('number')) out.push({ value: `calc:${calc.id}`, label: `${calc.label} (calculated)` });
    for (const bucket of definition.buckets) if (!kinds || kinds.includes('bucket')) out.push({ value: `bucket:${bucket.id}`, label: `${bucket.label} (ranges)` });
    return out;
  }, [getObject, can, definition.object, definition.calcs, definition.buckets, kinds]);
}

function GroupList({ title, help, groups, max, definition, onChange }: { title: string; help: string; groups: GroupSpec[]; max: number; definition: ReportDefinition; onChange: (groups: GroupSpec[]) => void }) {
  const { object: getObject } = useMeta();
  const options = useFieldOptions(definition);
  return (
    <div className="ss-rb-block">
      <div className="ss-rb-block-head"><Typography.Text strong>{title}</Typography.Text><Typography.Text type="secondary">{groups.length} of {max}</Typography.Text></div>
      {!groups.length && <Typography.Text type="secondary">{help}</Typography.Text>}
      {groups.map((group, index) => {
        const info = pathInfo(getObject, definition, group.field);
        return (
          <div className="ss-rb-item" key={`${group.field}:${index}`}>
            <div className="ss-rb-item-main">
              <Select className="ss-full" size="small" showSearch={{ optionFilterProp: 'label' }} value={group.field} options={options} aria-label={`${title} ${index + 1}`}
                onChange={(field) => onChange(replaced(groups, index, { field, grain: pathInfo(getObject, definition, field)?.kind === 'date' ? group.grain ?? 'month' : undefined }))} status={info ? undefined : 'error'} />
              {info?.kind === 'date' && <Select size="small" className="ss-rb-grain" value={group.grain ?? 'month'} options={GRAINS} onChange={(grain) => onChange(replaced(groups, index, { grain }))} aria-label="Date grouping" />}
            </div>
            <Mover index={index} count={groups.length} label={info?.label ?? 'group'} onMove={(to) => onChange(moved(groups, index, to))} onRemove={() => onChange(without(groups, index))} />
          </div>
        );
      })}
      {groups.length < max && <Select className="ss-full ss-rb-adder" size="small" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add group" options={options} onChange={(field: string | null) => field && onChange([...groups, { field, ...(pathInfo(getObject, definition, field)?.kind === 'date' ? { grain: 'month' as const } : {}) }])} aria-label={`Add to ${title.toLowerCase()}`} />}
    </div>
  );
}

// ---------- Dialogs ----------

function FormulaHelp({ where }: { where: 'column' | 'summary' }) {
  const help = useQuery({ queryKey: ['reports', 'formula-help'], queryFn: () => api<{ functions: Array<{ name: string; help: string; where: string }> }>('/api/reports/formula-help'), staleTime: Infinity });
  return (
    <Popover trigger="click" placement="left" title="Formula reference" content={(
      <div className="ss-rb-formula-help">
        <Typography.Paragraph>{where === 'column' ? 'Field names go in square brackets, for example [end_date] or [member_id.date_of_birth].' : 'Use other measure names, for example accepted / total * 100.'} Operators: + − * / = &lt; &gt; AND OR NOT.</Typography.Paragraph>
        <ul>{(help.data?.functions ?? []).filter((f) => f.where === 'both' || f.where === where).map((f) => <li key={f.name}><code>{f.help}</code></li>)}</ul>
      </div>
    )}>
      <Button size="small" type="link" icon={<QuestionCircleOutlined />}>Formula help</Button>
    </Popover>
  );
}

function CalcDialog({ open, initial, definition, onCancel, onSave }: { open: boolean; initial: CalcSpec | null; definition: ReportDefinition; onCancel: () => void; onSave: (calc: CalcSpec) => void }) {
  const [form] = Form.useForm();
  const options = useFieldOptions(definition);
  return (
    <Modal open={open} title={initial ? 'Edit calculated column' : 'New calculated column'} onCancel={onCancel} onOk={() => form.submit()} okText="Save" destroyOnHidden width={640}>
      <Form form={form} layout="vertical" initialValues={initial ?? { format: 'number' }} onFinish={(v) => onSave({ id: initial?.id ?? slugId(v.label, definition.calcs.map((c) => c.id)), label: v.label.trim(), formula: v.formula, format: v.format, decimals: v.decimals ?? undefined })}>
        <Form.Item name="label" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={80} /></Form.Item>
        <Form.Item label="Formula" required extra={<FormulaHelp where="column" />}>
          <Form.Item name="formula" noStyle rules={[{ required: true, message: 'Formula is required.' }]}><Input.TextArea rows={3} maxLength={2000} className="ss-rb-formula" spellCheck={false} placeholder='DATEDIFF(TODAY(), [enrolled_on], "days")' /></Form.Item>
        </Form.Item>
        <Form.Item label="Insert field">
          <Select showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Select field" options={options.filter((o) => !o.value.startsWith('bucket:') && o.value !== `calc:${initial?.id}`)}
            onChange={(field: string | null) => field && form.setFieldValue('formula', `${form.getFieldValue('formula') ?? ''}[${field}]`)} />
        </Form.Item>
        <Space size="large" wrap>
          <Form.Item name="format" label="Format"><Select className="ss-rb-format" options={[...FORMAT_OPTIONS, { value: 'text', label: 'Text' }]} /></Form.Item>
          <Form.Item name="decimals" label="Decimal places"><InputNumber min={0} max={4} /></Form.Item>
        </Space>
      </Form>
    </Modal>
  );
}

function BucketDialog({ open, initial, definition, onCancel, onSave }: { open: boolean; initial: BucketSpec | null; definition: ReportDefinition; onCancel: () => void; onSave: (bucket: BucketSpec) => void }) {
  const [form] = Form.useForm();
  const sources = useFieldOptions(definition, ['number']);
  return (
    <Modal open={open} title={initial ? 'Edit ranges' : 'New ranges'} onCancel={onCancel} onOk={() => form.submit()} okText="Save" destroyOnHidden width={640}>
      <Typography.Paragraph type="secondary">A value falls in a range when it is at least From and less than Up to.</Typography.Paragraph>
      <Form form={form} layout="vertical" initialValues={initial ?? { other: 'Other', ranges: [{ label: '', from: 0, to: null }] }}
        onFinish={(v) => onSave({ id: initial?.id ?? slugId(v.label, definition.buckets.map((b) => b.id)), label: v.label.trim(), source: v.source, other: v.other?.trim() || 'Other', ranges: (v.ranges as BucketSpec['ranges']).map((r) => ({ label: r.label.trim(), from: r.from ?? null, to: r.to ?? null })) })}>
        <Form.Item name="label" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="source" label="Source field" rules={[{ required: true, message: 'Source field is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={sources.filter((o) => o.value !== `bucket:${initial?.id}`)} /></Form.Item>
        <Form.List name="ranges" rules={[{ validator: async (_, ranges) => { if (!ranges?.length) throw new Error('Add at least one range.'); } }]}>
          {(fields, { add, remove }, { errors }) => (
            <>
              {fields.map((field) => (
                <Space key={field.key} align="baseline" wrap className="ss-rb-range">
                  <Form.Item name={[field.name, 'label']} rules={[{ required: true, message: 'Name is required.' }]}><Input placeholder="Name" maxLength={80} aria-label="Range name" /></Form.Item>
                  <Form.Item name={[field.name, 'from']}><InputNumber placeholder="From" aria-label="From (at least)" /></Form.Item>
                  <Form.Item name={[field.name, 'to']}><InputNumber placeholder="Up to" aria-label="Up to (less than)" /></Form.Item>
                  <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)} aria-label="Remove range" />
                </Space>
              ))}
              <Form.ErrorList errors={errors} />
              <Button icon={<PlusOutlined />} onClick={() => add({ label: '', from: null, to: null })}>Add range</Button>
            </>
          )}
        </Form.List>
        <Form.Item name="other" label="Label for other values" className="ss-gap-top"><Input maxLength={80} /></Form.Item>
      </Form>
    </Modal>
  );
}

function MeasureFilterDialog({ open, measure, definition, onCancel, onSave }: { open: boolean; measure: MeasureSpec | null; definition: ReportDefinition; onCancel: () => void; onSave: (filters: Filter[]) => void }) {
  const [filters, setFilters] = useState<Filter[]>((measure?.filters ?? []) as Filter[]);
  return (
    <Modal open={open} title="Measure filter" onCancel={onCancel} onOk={() => onSave(filters.filter(filterIsComplete))} okText="Save" destroyOnHidden width={720} afterOpenChange={(now) => now && setFilters((measure?.filters ?? []) as Filter[])}>
      <div className="ss-filters-inline"><FilterBuilder object={definition.object} filters={filters} match="and" onChange={(next) => setFilters(next)} /></div>
    </Modal>
  );
}

// ---------- Right: properties ----------

export function PropertiesPanel({ definition, onChange }: PanelProps) {
  const { object: getObject } = useMeta();
  const fieldOptions = useFieldOptions(definition);
  const numberOptions = useFieldOptions(definition, ['number']);
  const [calc, setCalc] = useState<{ item: CalcSpec | null } | null>(null);
  const [bucket, setBucket] = useState<{ item: BucketSpec | null } | null>(null);
  const [measureFilter, setMeasureFilter] = useState<number | null>(null);
  const measures = definition.measures;
  const setMeasure = (index: number, patch: Partial<MeasureSpec>) => onChange({ measures: replaced(measures, index, patch) });
  const measureName = (m: MeasureSpec) => m.label?.trim() || (m.fn === 'count' && !m.field ? 'Record count' : `${FN_OPTIONS.find((f) => f.value === m.fn)?.label ?? ''} ${m.field ? pathInfo(getObject, definition, m.field)?.shortLabel.toLowerCase() ?? '' : ''}`.trim());
  const targets = [...measures.map((m) => ({ value: m.id, label: measureName(m) })), ...definition.columns.filter((c) => pathInfo(getObject, definition, c.field)?.kind === 'number').map((c) => ({ value: c.field, label: `${pathInfo(getObject, definition, c.field)?.label} (record column)` }))];
  const chartInfo = CHART_TYPES.find((c) => c.value === definition.chart.type);

  const section = (key: string, label: ReactNode, children: ReactNode) => ({ key, label, children });
  return (
    <div className="ss-rb-props">
      <Collapse
        size="small" ghost defaultActiveKey={['groups', 'measures', 'chart']}
        items={[
          section('groups', 'Groups', (
            <>
              <GroupList title="Rows" help="No row groups" groups={definition.rows} max={3} definition={definition} onChange={(rows) => onChange({ rows })} />
              <GroupList title="Columns" help="No column groups" groups={definition.cols} max={2} definition={definition} onChange={(cols) => onChange({ cols })} />
            </>
          )),
          section('measures', `Measures (${measures.length})`, (
            <>
              {measures.map((measure, index) => (
                <div className="ss-rb-measure" key={measure.id}>
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-full" value={measure.fn} options={FN_OPTIONS} aria-label={`Measure ${index + 1} summary`}
                      onChange={(fn) => setMeasure(index, { fn, field: fn === 'count' || fn === 'formula' ? undefined : measure.field, formula: fn === 'formula' ? measure.formula ?? '' : undefined })} />
                    <Mover index={index} count={measures.length} label={measureName(measure)} onMove={(to) => onChange({ measures: moved(measures, index, to) })} onRemove={() => onChange({ measures: without(measures, index) })} />
                  </div>
                  {measure.fn === 'formula'
                    ? <Input.TextArea size="small" rows={2} className="ss-rb-formula" spellCheck={false} value={measure.formula} placeholder={`${measures[0]?.id ?? 'a'} / ${measures[1]?.id ?? 'b'} * 100`} onChange={(e) => setMeasure(index, { formula: e.target.value })} aria-label="Summary formula" />
                    : measure.fn !== 'count' && <Select size="small" className="ss-full" showSearch={{ optionFilterProp: 'label' }} value={measure.field} placeholder="Select field" options={['sum', 'avg', 'median'].includes(measure.fn) ? numberOptions : fieldOptions} onChange={(field) => setMeasure(index, { field })} aria-label="Field" status={measure.field ? undefined : 'warning'} />}
                  <Input size="small" value={measure.label} placeholder={measureName({ ...measure, label: undefined })} onChange={(e) => setMeasure(index, { label: e.target.value })} aria-label="Measure label" maxLength={80} />
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-full" value={measure.format ?? null} placeholder="Format" allowClear options={FORMAT_OPTIONS} onChange={(format) => setMeasure(index, { format: format ?? undefined })} aria-label="Format" />
                    <InputNumber size="small" min={0} max={4} value={measure.decimals} placeholder="Decimals" onChange={(decimals) => setMeasure(index, { decimals: decimals ?? undefined })} aria-label="Decimal places" className="ss-rb-decimals" />
                    <Select size="small" className="ss-full" value={measure.show ?? 'value'} aria-label="Show value as" onChange={(show) => setMeasure(index, { show })}
                      options={[{ value: 'value', label: 'Value' }, { value: 'pct_total', label: '% of grand total' }, { value: 'pct_row', label: '% of row' }, { value: 'pct_col', label: '% of column' }]} />
                  </div>
                  <div className="ss-rb-item">
                    <Typography.Text type="secondary" className="ss-rb-id">Formula name: <code>{measure.id}</code></Typography.Text>
                    {measure.fn !== 'formula' && <Button size="small" type="link" icon={<FilterOutlined />} onClick={() => setMeasureFilter(index)}>{measure.filters?.length ? `Measure filter (${measure.filters.length})` : 'Measure filter'}</Button>}
                  </div>
                </div>
              ))}
              <Space wrap>
                <Button size="small" icon={<PlusOutlined />} disabled={measures.length >= 12} onClick={() => onChange({ measures: [...measures, { id: slugId('count', measures.map((m) => m.id)), fn: 'count' }] })}>Add measure</Button>
                <Button size="small" icon={<FunctionOutlined />} disabled={measures.length >= 12} onClick={() => onChange({ measures: [...measures, { id: slugId('formula', measures.map((m) => m.id)), fn: 'formula', formula: '', format: 'percent', decimals: 1 }] })}>Add formula</Button>
                <FormulaHelp where="summary" />
              </Space>
            </>
          )),
          section('chart', 'Chart', (
            <>
              <Select className="ss-full" value={definition.chart.type} options={CHART_TYPES.map((c) => ({ value: c.value, label: c.label }))} onChange={(type) => onChange({ chart: { ...definition.chart, type } })} aria-label="Chart type" />
              <Typography.Text type="secondary" className="ss-rb-hint">{chartInfo?.needs}</Typography.Text>
              {measures.length > 1 && <Select className="ss-full ss-rb-adder" allowClear placeholder="Measure" value={definition.chart.measure} options={measures.map((m) => ({ value: m.id, label: measureName(m) }))} onChange={(measure) => onChange({ chart: { ...definition.chart, measure } })} aria-label="Chart measure" />}
              {definition.chart.type === 'scatter' && <Select className="ss-full ss-rb-adder" allowClear placeholder="Second measure" value={definition.chart.measure2} options={measures.map((m) => ({ value: m.id, label: measureName(m) }))} onChange={(measure2) => onChange({ chart: { ...definition.chart, measure2 } })} aria-label="Second measure" />}
              {definition.chart.type === 'gauge' && <InputNumber className="ss-full ss-rb-adder" placeholder="Target" value={definition.chart.target} onChange={(target) => onChange({ chart: { ...definition.chart, target: target ?? undefined } })} aria-label="Target" />}
              <Checkbox className="ss-rb-adder" checked={Boolean(definition.chart.showLabels)} onChange={(e) => onChange({ chart: { ...definition.chart, showLabels: e.target.checked } })}>Show values</Checkbox>
            </>
          )),
          section('columns', `Record columns (${definition.columns.length})`, (
            <>
              {definition.columns.map((column, index) => {
                const info = pathInfo(getObject, definition, column.field);
                return (
                  <div className="ss-rb-item" key={column.field}>
                    <Input size="small" value={column.label} placeholder={info?.label ?? 'Field removed'} status={info ? undefined : 'error'} onChange={(e) => onChange({ columns: replaced(definition.columns, index, { label: e.target.value || undefined }) })} aria-label={`Label for ${info?.label ?? 'column'}`} maxLength={80} />
                    <Mover index={index} count={definition.columns.length} label={info?.label ?? 'column'} onMove={(to) => onChange({ columns: moved(definition.columns, index, to) })} onRemove={() => onChange({ columns: without(definition.columns, index) })} />
                  </div>
                );
              })}
              <Select className="ss-full ss-rb-adder" size="small" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add column" options={fieldOptions.filter((o) => !definition.columns.some((c) => c.field === o.value))} onChange={(field: string | null) => field && onChange({ columns: [...definition.columns, { field }] })} aria-label="Add record column" />
              <Select className="ss-full ss-rb-adder" size="small" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Sort by" value={definition.detailSort?.[0]?.field} options={fieldOptions} onChange={(field) => onChange({ detailSort: field ? [{ field, dir: definition.detailSort?.[0]?.dir ?? 'asc' }] : [] })} aria-label="Sort by" />
              {definition.detailSort?.[0] && <Select className="ss-full ss-rb-adder" size="small" value={definition.detailSort[0].dir} options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} onChange={(dir) => onChange({ detailSort: [{ field: definition.detailSort![0]!.field, dir }] })} aria-label="Sort direction" />}
            </>
          )),
          section('calcs', `Calculated columns and ranges (${definition.calcs.length + definition.buckets.length})`, (
            <>
              {definition.calcs.map((item, index) => (
                <div className="ss-rb-item" key={item.id}>
                  <span className="ss-rb-item-main"><Tag>Formula</Tag>{item.label}</span>
                  <span className="ss-rb-mover"><Button size="small" type="text" icon={<EditOutlined />} onClick={() => setCalc({ item })} aria-label={`Edit ${item.label}`} /><Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onChange({ calcs: without(definition.calcs, index) })} aria-label={`Remove ${item.label}`} /></span>
                </div>
              ))}
              {definition.buckets.map((item, index) => (
                <div className="ss-rb-item" key={item.id}>
                  <span className="ss-rb-item-main"><Tag>Ranges</Tag>{item.label}</span>
                  <span className="ss-rb-mover"><Button size="small" type="text" icon={<EditOutlined />} onClick={() => setBucket({ item })} aria-label={`Edit ${item.label}`} /><Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onChange({ buckets: without(definition.buckets, index) })} aria-label={`Remove ${item.label}`} /></span>
                </div>
              ))}
              <Space wrap className="ss-rb-adder">
                <Button size="small" icon={<FunctionOutlined />} onClick={() => setCalc({ item: null })}>New calculated column</Button>
                <Button size="small" icon={<PlusOutlined />} onClick={() => setBucket({ item: null })}>New ranges</Button>
              </Space>
            </>
          )),
          section('highlights', `Highlights (${definition.highlights.length})`, (
            <>
              {definition.highlights.map((rule, index) => (
                <div className="ss-rb-measure" key={index}>
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-full" value={rule.target} options={targets} onChange={(target) => onChange({ highlights: replaced(definition.highlights, index, { target }) })} aria-label="Value to highlight" />
                    <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onChange({ highlights: without(definition.highlights, index) })} aria-label="Remove highlight" />
                  </div>
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-rb-op" value={rule.op} onChange={(op) => onChange({ highlights: replaced(definition.highlights, index, { op }) })} aria-label="Condition"
                      options={[{ value: 'gt', label: 'Greater than' }, { value: 'gte', label: 'Greater than or equal to' }, { value: 'lt', label: 'Less than' }, { value: 'lte', label: 'Less than or equal to' }, { value: 'eq', label: 'Equals' }, { value: 'between', label: 'Between' }]} />
                    <InputNumber size="small" value={rule.value} onChange={(value) => onChange({ highlights: replaced(definition.highlights, index, { value: value ?? 0 }) })} aria-label="Value" />
                    {rule.op === 'between' && <InputNumber size="small" value={rule.value2} onChange={(value2) => onChange({ highlights: replaced(definition.highlights, index, { value2: value2 ?? undefined }) })} aria-label="Second value" />}
                    <Select size="small" className="ss-rb-color" value={rule.color} onChange={(color) => onChange({ highlights: replaced(definition.highlights, index, { color }) })} aria-label="Color"
                      options={(['green', 'gold', 'red', 'blue'] as const).map((color) => ({ value: color, label: <span className={`ss-hl ss-hl-${color}`}>{color === 'gold' ? 'Amber' : color[0]!.toUpperCase() + color.slice(1)}</span> }))} />
                  </div>
                </div>
              ))}
              <Button size="small" icon={<PlusOutlined />} disabled={!targets.length} onClick={() => onChange({ highlights: [...definition.highlights, { target: targets[0]!.value, op: 'gt', value: 0, color: 'gold' } as Highlight] })}>Add highlight</Button>
            </>
          )),
          section('options', 'Sort, limit, and totals', (
            <>
              <Select className="ss-full" value={definition.sort?.by ?? 'label'} aria-label="Sort by" onChange={(by) => onChange({ sort: { by, dir: definition.sort?.dir ?? (by === 'label' ? 'asc' : 'desc') } })}
                options={[{ value: 'label', label: 'Sort by group name' }, ...measures.map((m) => ({ value: m.id, label: `Sort by ${measureName(m).toLowerCase()}` }))]} />
              <Select className="ss-full ss-rb-adder" value={definition.sort?.dir ?? 'asc'} aria-label="Sort direction" onChange={(dir) => onChange({ sort: { by: definition.sort?.by ?? 'label', dir } })} options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} />
              <div className="ss-rb-item ss-rb-adder"><Typography.Text>Limit to top</Typography.Text><InputNumber min={1} max={5000} value={definition.limit ?? undefined} placeholder="All" onChange={(limit) => onChange({ limit: limit ?? null })} aria-label="Top groups to show" /><Typography.Text>groups</Typography.Text></div>
              <Checkbox className="ss-rb-check" checked={definition.showSubtotals !== false} onChange={(e) => onChange({ showSubtotals: e.target.checked })}>Show subtotals</Checkbox>
              <Checkbox className="ss-rb-check" checked={definition.showTotals !== false} onChange={(e) => onChange({ showTotals: e.target.checked })}>Show grand total</Checkbox>
              <Checkbox className="ss-rb-check" checked={definition.showDetails !== false} onChange={(e) => onChange({ showDetails: e.target.checked })}>Show detail rows</Checkbox>
            </>
          )),
          section('dashboard', 'Dashboard filters', (
            <>
              <Select className="ss-full ss-rb-adder" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Period field" value={definition.dashboardFields?.date} aria-label="Period field"
                options={[{ value: 'none', label: 'Do not filter by period' }, ...fieldOptions.filter((o) => pathInfo(getObject, definition, o.value)?.kind === 'date')]} onChange={(date) => onChange({ dashboardFields: { ...definition.dashboardFields, date } })} />
              <Select className="ss-full ss-rb-adder" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Care manager field" value={definition.dashboardFields?.careManager} aria-label="Care manager field"
                options={[{ value: 'none', label: 'Do not filter by care manager' }, ...fieldOptions.filter((o) => pathInfo(getObject, definition, o.value)?.kind === 'person')]} onChange={(careManager) => onChange({ dashboardFields: { ...definition.dashboardFields, careManager } })} />
            </>
          )),
        ]}
      />
      {definition.cols.length > 0 && !definition.rows.length && <Alert type="info" showIcon title="Add a row group to use column groups." />}
      <CalcDialog open={Boolean(calc)} initial={calc?.item ?? null} definition={definition} onCancel={() => setCalc(null)} onSave={(item) => { onChange({ calcs: calc?.item ? definition.calcs.map((c) => (c.id === item.id ? item : c)) : [...definition.calcs, item] }); setCalc(null); }} />
      <BucketDialog open={Boolean(bucket)} initial={bucket?.item ?? null} definition={definition} onCancel={() => setBucket(null)} onSave={(item) => { onChange({ buckets: bucket?.item ? definition.buckets.map((b) => (b.id === item.id ? item : b)) : [...definition.buckets, item] }); setBucket(null); }} />
      <MeasureFilterDialog open={measureFilter !== null} measure={measureFilter !== null ? measures[measureFilter] ?? null : null} definition={definition} onCancel={() => setMeasureFilter(null)} onSave={(filters) => { if (measureFilter !== null) setMeasure(measureFilter, { filters: filters.length ? filters : undefined }); setMeasureFilter(null); }} />
    </div>
  );
}

// ---------- Filters (reuses the list filter builder, once per linked record type) ----------

export function ReportFilters({ definition, onChange }: PanelProps) {
  const { object: getObject, can } = useMeta();
  const root = getObject(definition.object);
  const groups = useMemo(() => {
    // Filters are stored with their full field name; each linked record type gets its own filter builder.
    const map = new Map<string, Filter[]>([['', []]]);
    for (const filter of definition.filters) {
      if (filter.field.startsWith('calc:') || filter.field.startsWith('bucket:')) continue;
      const info = pathInfo(getObject, definition, filter.field);
      const parts = filter.field.split('.');
      const isPerson = info && !info.field && parts.length > 1;
      if (isPerson) continue;
      const prefix = parts.slice(0, -1).join('.');
      if (!map.has(prefix)) map.set(prefix, []);
      map.get(prefix)!.push({ ...(filter as Filter), field: parts[parts.length - 1]! });
    }
    return map;
  }, [definition, getObject]);
  const other = definition.filters.filter((filter) => filter.field.startsWith('calc:') || filter.field.startsWith('bucket:') || (filter.field.includes('.') && !pathInfo(getObject, definition, filter.field)?.field));
  const links = useMemo(() => {
    const out: Array<{ value: string; label: string; object: string }> = [];
    const walk = (objectKey: string, prefix: string, trail: string, depth: number) => {
      for (const field of getObject(objectKey)?.fields ?? []) {
        if (field.type !== 'lookup' || !field.ref || !getObject(field.ref) || !can(`${field.ref}.view`)) continue;
        const path = `${prefix}${field.key}`;
        const label = trail ? `${trail} › ${field.label}` : field.label;
        out.push({ value: path, label, object: field.ref });
        if (depth < 1) walk(field.ref, `${path}.`, label, depth + 1);
      }
    };
    walk(definition.object, '', '', 0);
    return out;
  }, [definition.object, getObject, can]);
  const [opened, setOpened] = useState<string[]>([]);
  if (!root) return null;

  const setGroup = (prefix: string, filters: Filter[], match: 'and' | 'or') => {
    const rebuilt: ReportDefinition['filters'] = [];
    for (const key of new Set([...groups.keys(), ...opened, prefix])) rebuilt.push(...(key === prefix ? filters : groups.get(key) ?? []).map((f) => ({ ...f, field: key ? `${key}.${f.field}` : f.field })));
    onChange({ filters: [...rebuilt, ...other], match });
  };
  const prefixes = [...new Set([...groups.keys(), ...opened])];
  const count = definition.filters.length;
  return (
    <div className="ss-rb-filters">
      {prefixes.map((prefix) => {
        const link = links.find((l) => l.value === prefix);
        const objectKey = prefix ? link?.object : definition.object;
        if (!objectKey) return null;
        return (
          <div key={prefix || 'root'} className="ss-rb-filter-group">
            {prefix && <Typography.Text strong>Filters on {link?.label}</Typography.Text>}
            <div className="ss-filters-inline"><FilterBuilder object={objectKey} filters={groups.get(prefix) ?? []} match={definition.match ?? 'and'} onChange={(filters, match) => setGroup(prefix, filters, match)} /></div>
          </div>
        );
      })}
      {other.map((filter) => <Tag key={`${filter.field}:${filter.op}`} closable onClose={() => onChange({ filters: definition.filters.filter((f) => f !== filter) })}>{pathInfo(getObject, definition, filter.field)?.label ?? filter.field} {filter.op.replace('_', ' ')} {Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value ?? '')}</Tag>)}
      <Space wrap className="ss-rb-adder">
        {links.length > 0 && <Select className="ss-rb-link-select" size="small" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add related record filter" options={links.filter((l) => !prefixes.includes(l.value))} onChange={(value: string | null) => value && setOpened((current) => [...current, value])} aria-label="Add related record filter" />}
        {count > 1 && (
          <Tooltip title="Filters are numbered in the order shown. Leave empty to match all.">
            <Input size="small" className="ss-rb-logic" allowClear placeholder={`Filter logic: 1 AND (2 OR ${Math.min(count, 3)})`} value={definition.logic ?? ''} onChange={(e) => onChange({ logic: e.target.value || undefined })} aria-label="Filter logic" maxLength={200} />
          </Tooltip>
        )}
      </Space>
    </div>
  );
}
